use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_BARCODE: &str = "|| | ||| || | | ||| || | || ||| | || ||";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeyValueLine {
    pub label: String,
    pub value: String,
    #[serde(default)]
    pub bold: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TableColumn {
    pub label: String,
    #[serde(default = "default_align")]
    pub align: String,
    #[serde(default)]
    pub width_pct: f32,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub muted: bool,
}

fn default_align() -> String {
    "left".to_string()
}

fn default_cut_mode() -> String {
    "tight".to_string()
}

fn default_category() -> String {
    "custom".to_string()
}

fn default_barcode() -> String {
    DEFAULT_BARCODE.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub id: String,
    pub title: String,
    #[serde(default = "default_category")]
    pub category: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub date_display: String,
    #[serde(default = "default_cut_mode")]
    pub cut_mode: String,
    #[serde(default)]
    pub metadata: Vec<KeyValueLine>,
    #[serde(default)]
    pub columns: Vec<TableColumn>,
    #[serde(default)]
    pub rows: Vec<Vec<String>>,
    #[serde(default)]
    pub summary: Vec<KeyValueLine>,
    #[serde(default = "default_barcode")]
    pub barcode: String,
    #[serde(default)]
    pub job_id: String,
    #[serde(default)]
    pub highlight: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptsPayload {
    pub receipts: Vec<Receipt>,
    pub store_dir: String,
    pub downloads_dir: String,
}

pub fn default_store_dir() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.trim().is_empty() {
            return PathBuf::from(appdata)
                .join("NanamiReceipts")
                .join("receipts");
        }
    }
    if let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
        return PathBuf::from(home)
            .join(".nanami-receipts")
            .join("receipts");
    }
    PathBuf::from("receipts")
}

pub fn default_downloads_dir() -> PathBuf {
    if let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
        let dl = PathBuf::from(&home).join("Downloads");
        if dl.exists() {
            return dl;
        }
        return PathBuf::from(home);
    }
    PathBuf::from(".")
}

pub fn sanitize_id(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Receipt ID cannot be empty.".to_string());
    }
    let mut out = String::with_capacity(trimmed.len());
    for ch in trimmed.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else if ch.is_whitespace() {
            out.push('-');
        }
    }
    let cleaned = out.trim_matches(|c| c == '-' || c == '_').to_string();
    if cleaned.is_empty() || cleaned.contains("..") {
        return Err("Receipt ID contains no valid filename characters.".to_string());
    }
    if cleaned.len() > 80 {
        Ok(cleaned[..80].to_string())
    } else {
        Ok(cleaned)
    }
}

pub fn ensure_store_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir)
        .map_err(|e| format!("Failed to create receipts store folder: {e}"))
}

pub fn list_receipts_in(dir: &Path) -> Result<Vec<Receipt>, String> {
    ensure_store_dir(dir)?;
    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Failed to read receipts folder: {e}"))?;

    let mut items: Vec<(String, u128, Receipt)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let is_json = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.eq_ignore_ascii_case("json"))
            .unwrap_or(false);
        if !is_json {
            continue;
        }
        let raw = match fs::read_to_string(&path) {
            Ok(s) => s,
            Err(_) => continue,
        };
        let mut receipt: Receipt = match serde_json::from_str(&raw) {
            Ok(r) => r,
            Err(_) => continue,
        };
        if receipt.id.trim().is_empty() {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                receipt.id = stem.to_string();
            }
        }
        if receipt.barcode.trim().is_empty() {
            receipt.barcode = DEFAULT_BARCODE.to_string();
        }
        if receipt.job_id.trim().is_empty() {
            receipt.job_id = receipt.id.clone();
        }
        let mtime = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let sort_key = receipt.created_at.clone();
        items.push((sort_key, mtime, receipt));
    }

    // Sort newest first by createdAt ISO timestamp, falling back to mtime and ID
    items.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.cmp(&a.1))
            .then_with(|| b.2.id.cmp(&a.2.id))
    });

    Ok(items.into_iter().map(|(_, _, r)| r).collect())
}

pub fn save_receipt_in(dir: &Path, mut receipt: Receipt) -> Result<Receipt, String> {
    ensure_store_dir(dir)?;
    let safe_id = sanitize_id(&receipt.id)?;
    receipt.id = safe_id.clone();
    if receipt.job_id.trim().is_empty() {
        receipt.job_id = safe_id.clone();
    }
    if receipt.barcode.trim().is_empty() {
        receipt.barcode = DEFAULT_BARCODE.to_string();
    }
    if receipt.cut_mode != "full" && receipt.cut_mode != "tight" {
        receipt.cut_mode = "tight".to_string();
    }

    let final_path = dir.join(format!("{safe_id}.json"));
    let tmp_path = dir.join(format!(".{safe_id}.json.tmp"));
    let json = serde_json::to_string_pretty(&receipt)
        .map_err(|e| format!("Failed to serialize receipt: {e}"))?;

    fs::write(&tmp_path, json.as_bytes())
        .map_err(|e| format!("Failed to write temporary receipt file: {e}"))?;
    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&tmp_path, &final_path)
        .map_err(|e| format!("Failed to commit receipt file: {e}"))?;

    Ok(receipt)
}

pub fn delete_receipt_in(dir: &Path, id: &str) -> Result<(), String> {
    let safe_id = sanitize_id(id)?;
    let path = dir.join(format!("{safe_id}.json"));
    if path.exists() {
        fs::remove_file(&path)
            .map_err(|e| format!("Failed to delete receipt: {e}"))?;
    }
    Ok(())
}

pub fn directory_fingerprint(dir: &Path) -> Vec<(String, u64, u128)> {
    let mut fp = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return fp;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_json = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.eq_ignore_ascii_case("json"))
            .unwrap_or(false);
        if !is_json {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let meta = entry.metadata().ok();
        let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime = meta
            .and_then(|m| m.modified().ok())
            .and_then(|t: SystemTime| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis())
            .unwrap_or(0);
        fp.push((name, len, mtime));
    }
    fp.sort();
    fp
}

pub fn sanitize_png_filename(raw: &str) -> String {
    let stem = raw
        .trim()
        .trim_end_matches(".png")
        .trim_end_matches(".PNG");
    let cleaned = sanitize_id(stem).unwrap_or_else(|_| "nanami-receipt".to_string());
    format!("{cleaned}.png")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn sample_receipt(id: &str, created_at: &str) -> Receipt {
        Receipt {
            id: id.to_string(),
            title: "MLBB DIAMOND TOP UP SLIP".to_string(),
            category: "topup".to_string(),
            created_at: created_at.to_string(),
            date_display: "2026-12-15  12:06 AM".to_string(),
            cut_mode: "tight".to_string(),
            metadata: vec![
                KeyValueLine {
                    label: "DATE".to_string(),
                    value: "2026-12-15  12:06 AM".to_string(),
                    bold: false,
                },
                KeyValueLine {
                    label: "USER ID".to_string(),
                    value: "2291891442 (17610)".to_string(),
                    bold: false,
                },
            ],
            columns: vec![
                TableColumn {
                    label: "#".to_string(),
                    align: "left".to_string(),
                    width_pct: 9.0,
                    bold: true,
                    muted: false,
                },
                TableColumn {
                    label: "ITEM DESCRIPTION".to_string(),
                    align: "left".to_string(),
                    width_pct: 62.0,
                    bold: false,
                    muted: false,
                },
                TableColumn {
                    label: "AMOUNT".to_string(),
                    align: "right".to_string(),
                    width_pct: 29.0,
                    bold: false,
                    muted: true,
                },
            ],
            rows: vec![
                vec!["01".to_string(), "300 MLBB Diamonds".to_string(), "PHP 300.00".to_string()],
                vec!["02".to_string(), "Service Fee (2%)".to_string(), "PHP 6.00".to_string()],
            ],
            summary: vec![
                KeyValueLine {
                    label: "TOTAL AMOUNT".to_string(),
                    value: "PHP 306.00".to_string(),
                    bold: true,
                },
            ],
            barcode: DEFAULT_BARCODE.to_string(),
            job_id: id.to_string(),
            highlight: "PHP 306.00".to_string(),
        }
    }

    #[test]
    fn sanitize_id_blocks_path_traversal_and_cleans_spaces() {
        assert_eq!(sanitize_id("20261215 MLBB300").unwrap(), "20261215-MLBB300");
        assert_eq!(sanitize_id("../etc/passwd").unwrap(), "etcpasswd");
        assert!(sanitize_id("   ").is_err());
        assert!(sanitize_id("...").is_err());
    }

    #[test]
    fn save_list_sort_and_delete_roundtrip() {
        let base = std::env::temp_dir().join(format!(
            "nanami_receipts_test_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or(Duration::ZERO)
                .as_nanos()
        ));
        let older = sample_receipt("20261214-OLDER", "2026-12-14T10:00:00+08:00");
        let newer = sample_receipt("20261215-MLBB300-17610", "2026-12-15T00:06:00+08:00");

        save_receipt_in(&base, older).unwrap();
        save_receipt_in(&base, newer).unwrap();

        let listed = list_receipts_in(&base).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, "20261215-MLBB300-17610");
        assert_eq!(listed[1].id, "20261214-OLDER");

        delete_receipt_in(&base, "20261214-OLDER").unwrap();
        let after = list_receipts_in(&base).unwrap();
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].id, "20261215-MLBB300-17610");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn sanitize_png_filename_appends_extension() {
        assert_eq!(
            sanitize_png_filename("20261215-MLBB300-17610"),
            "20261215-MLBB300-17610.png"
        );
        assert_eq!(
            sanitize_png_filename("receipt 01.png"),
            "receipt-01.png"
        );
    }
}
