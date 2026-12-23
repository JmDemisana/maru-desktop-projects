use serde::Deserialize;
use serde_json::json;

use crate::models::{GameEntry, MetadataSearchResult};

/// Returns `(cover_url, hero_url, logo_url, header_url)` from Steam's public fastly CDN.
pub fn steam_cdn_urls(appid: u64) -> (String, String, String, String) {
    let base = format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{appid}");
    (
        format!("{base}/library_600x900_2x.jpg"),
        format!("{base}/library_hero.jpg"),
        format!("{base}/logo.png"),
        format!("{base}/header.jpg"),
    )
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("NanamiPlay/1.0 (Unified Desktop Game Launcher)")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))
}

#[derive(Debug, Deserialize)]
struct SteamSearchResponse {
    #[serde(default)]
    items: Vec<SteamSearchItem>,
}

#[derive(Debug, Deserialize)]
struct SteamSearchItem {
    id: u64,
    name: String,
    #[serde(default)]
    tiny_image: String,
}

pub async fn search_steam_store(query: &str) -> Result<Vec<MetadataSearchResult>, String> {
    let client = http_client()?;
    let resp = client
        .get("https://store.steampowered.com/api/storesearch/")
        .query(&[("term", query), ("l", "english"), ("cc", "US")])
        .send()
        .await
        .map_err(|e| format!("Steam search failed: {e}"))?;

    let data: SteamSearchResponse = resp
        .json()
        .await
        .map_err(|e| format!("Steam search parse error: {e}"))?;

    Ok(data
        .items
        .into_iter()
        .take(10)
        .map(|it| MetadataSearchResult {
            source: "steam".to_string(),
            external_id: it.id.to_string(),
            title: it.name,
            subtitle: format!("Steam AppID {}", it.id),
            thumbnail_url: it.tiny_image,
        })
        .collect())
}

pub async fn enrich_game_from_steam(game: &mut GameEntry, appid: u64) -> Result<(), String> {
    let client = http_client()?;
    let url = format!(
        "https://store.steampowered.com/api/appdetails?appids={appid}&l=english"
    );
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Steam details request failed: {e}"))?;

    let root: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Steam details parse error: {e}"))?;

    let key = appid.to_string();
    let entry = root
        .get(&key)
        .ok_or_else(|| "Steam appdetails missing AppID entry".to_string())?;

    if !entry.get("success").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Err(format!("Steam Store returned no details for AppID {appid}"));
    }

    let data = entry
        .get("data")
        .ok_or_else(|| "Steam appdetails missing data object".to_string())?;

    game.steam_appid = Some(appid);
    let (cover_url, hero_url, logo_url, header_url) = steam_cdn_urls(appid);
    game.cover_url = cover_url;
    game.hero_url = hero_url;
    game.logo_url = logo_url;
    game.header_url = data
        .get("header_image")
        .and_then(|v| v.as_str())
        .map(String::from)
        .unwrap_or(header_url);

    if let Some(desc) = data.get("short_description").and_then(|v| v.as_str()) {
        if !desc.trim().is_empty() {
            game.description = strip_basic_html(desc);
        }
    }
    if let Some(devs) = data.get("developers").and_then(|v| v.as_array()) {
        let joined: Vec<&str> = devs.iter().filter_map(|v| v.as_str()).collect();
        if !joined.is_empty() {
            game.developer = joined.join(", ");
        }
    }
    if let Some(pubs) = data.get("publishers").and_then(|v| v.as_array()) {
        let joined: Vec<&str> = pubs.iter().filter_map(|v| v.as_str()).collect();
        if !joined.is_empty() {
            game.publisher = joined.join(", ");
        }
    }
    if let Some(date) = data
        .get("release_date")
        .and_then(|r| r.get("date"))
        .and_then(|v| v.as_str())
    {
        if !date.trim().is_empty() {
            game.release_date = date.to_string();
        }
    }
    if let Some(genres) = data.get("genres").and_then(|v| v.as_array()) {
        let list: Vec<String> = genres
            .iter()
            .filter_map(|g| g.get("description").and_then(|d| d.as_str()).map(String::from))
            .collect();
        if !list.is_empty() {
            game.genres = list;
        }
    }
    if let Some(shots) = data.get("screenshots").and_then(|v| v.as_array()) {
        let list: Vec<String> = shots
            .iter()
            .take(8)
            .filter_map(|s| {
                s.get("path_thumbnail")
                    .or_else(|| s.get("path_full"))
                    .and_then(|u| u.as_str())
                    .map(String::from)
            })
            .collect();
        if !list.is_empty() {
            game.screenshots = list;
        }
    }

    Ok(())
}

pub async fn search_vndb(query: &str) -> Result<Vec<MetadataSearchResult>, String> {
    let client = http_client()?;
    let body = json!({
        "filters": ["search", "=", query],
        "fields": "id, title, released, image.url, developers.name",
        "results": 10
    });

    let resp = client
        .post("https://api.vndb.org/kana/vn")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("VNDB search failed: {e}"))?;

    let root: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("VNDB parse error: {e}"))?;

    let results = root
        .get("results")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(results
        .into_iter()
        .filter_map(|item| {
            let id = item.get("id")?.as_str()?.to_string();
            let title = item.get("title")?.as_str()?.to_string();
            let released = item
                .get("released")
                .and_then(|v| v.as_str())
                .unwrap_or("Unknown date");
            let dev = item
                .get("developers")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|d| d.get("name"))
                .and_then(|n| n.as_str())
                .unwrap_or("VNDB");
            let thumb = item
                .get("image")
                .and_then(|img| img.get("url"))
                .and_then(|u| u.as_str())
                .unwrap_or("")
                .to_string();

            Some(MetadataSearchResult {
                source: "vndb".to_string(),
                external_id: id.clone(),
                title,
                subtitle: format!("{id} | {dev} | {released}"),
                thumbnail_url: thumb,
            })
        })
        .collect())
}

pub async fn enrich_game_from_vndb(game: &mut GameEntry, vndb_id: &str) -> Result<(), String> {
    let client = http_client()?;
    let body = json!({
        "filters": ["id", "=", vndb_id],
        "fields": "id, title, description, released, image.url, developers.name, tags.name, screenshots.url, screenshots.sexual",
        "results": 1
    });

    let resp = client
        .post("https://api.vndb.org/kana/vn")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("VNDB details request failed: {e}"))?;

    let root: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("VNDB details parse error: {e}"))?;

    let item = root
        .get("results")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .ok_or_else(|| format!("VNDB returned no entry for {vndb_id}"))?;

    game.vndb_id = Some(vndb_id.to_string());

    if let Some(desc) = item.get("description").and_then(|v| v.as_str()) {
        game.description = strip_vndb_bbcode(desc);
    }
    if let Some(rel) = item.get("released").and_then(|v| v.as_str()) {
        game.release_date = rel.to_string();
    }
    if let Some(devs) = item.get("developers").and_then(|v| v.as_array()) {
        let names: Vec<&str> = devs
            .iter()
            .filter_map(|d| d.get("name").and_then(|n| n.as_str()))
            .collect();
        if !names.is_empty() {
            game.developer = names.join(", ");
            game.publisher = game.developer.clone();
        }
    }
    if let Some(img_url) = item
        .get("image")
        .and_then(|i| i.get("url"))
        .and_then(|u| u.as_str())
    {
        game.cover_url = img_url.to_string();
        if game.header_url.is_empty() {
            game.header_url = img_url.to_string();
        }
    }
    if let Some(tags) = item.get("tags").and_then(|v| v.as_array()) {
        let list: Vec<String> = tags
            .iter()
            .take(8)
            .filter_map(|t| t.get("name").and_then(|n| n.as_str()).map(String::from))
            .collect();
        if !list.is_empty() {
            game.genres = list;
        }
    }
    if let Some(shots) = item.get("screenshots").and_then(|v| v.as_array()) {
        let list: Vec<String> = shots
            .iter()
            .filter(|s| s.get("sexual").and_then(|x| x.as_f64()).unwrap_or(0.0) < 1.0)
            .take(8)
            .filter_map(|s| s.get("url").and_then(|u| u.as_str()).map(String::from))
            .collect();
        if !list.is_empty() {
            if game.hero_url.is_empty() {
                game.hero_url = list[0].clone();
            }
            game.screenshots = list;
        }
    }

    Ok(())
}

fn strip_basic_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()
        .to_string()
}

fn strip_vndb_bbcode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_bracket = false;
    for ch in input.chars() {
        match ch {
            '[' => in_bracket = true,
            ']' => in_bracket = false,
            _ if !in_bracket => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_steam_cdn_urls() {
        let (cover, hero, logo, header) = steam_cdn_urls(367520);
        assert!(cover.ends_with("/367520/library_600x900_2x.jpg"));
        assert!(hero.ends_with("/367520/library_hero.jpg"));
        assert!(logo.ends_with("/367520/logo.png"));
        assert!(header.ends_with("/367520/header.jpg"));
    }

    #[test]
    fn strips_html_and_bbcode() {
        assert_eq!(strip_basic_html("<b>Hello</b> &amp; <i>World</i>"), "Hello & World");
        assert_eq!(strip_vndb_bbcode("See [url=https://vndb.org]here[/url]!"), "See here!");
    }
}
