"""Agent-side helper CLI to sync Steam owned games + PH PHP prices
directly into %LOCALAPPDATA%\\GamesVault\\library.json.

Usage:
  py sync_steam.py dex10101
  py sync_steam.py https://steamcommunity.com/id/dex10101/
  py sync_steam.py <steamid64> --api-key <STEAM_WEB_API_KEY>
"""

from __future__ import annotations

import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DATA_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "GamesVault"
DATA_DIR.mkdir(parents=True, exist_ok=True)
LIBRARY_PATH = DATA_DIR / "library.json"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize_title(title: str) -> str:
    s = html.unescape(title or "").lower().strip()
    for ch in ("™", "®", "©"):
        s = s.replace(ch, "")
    s = re.sub(r"\s*[-:]\s*(mobile|android|pc edition|standard edition)$", "", s, flags=re.I)
    s = re.sub(r"\s+mobile$", "", s, flags=re.I)
    s = s.replace("&", " and ")
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


def http_get(url: str, timeout: int = 20) -> tuple[int, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", errors="replace")
    except Exception as e:
        return 0, str(e)


def parse_steam_target(raw: str) -> tuple[str, str]:
    s = raw.strip().rstrip("/")
    m_p = re.search(r"steamcommunity\.com/profiles/(\d{17})", s)
    if m_p:
        return m_p.group(1), ""
    m_i = re.search(r"steamcommunity\.com/id/([^/?#]+)", s)
    if m_i:
        return "", m_i.group(1)
    if re.fullmatch(r"\d{17}", s):
        return s, ""
    return "", s


def fetch_steam_owned(steamid64: str, vanity: str, api_key: str = "") -> list[dict[str, Any]]:
    if api_key:
        if not steamid64 and vanity:
            st, body = http_get(
                f"https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/?key={urllib.parse.quote(api_key)}&vanityurl={urllib.parse.quote(vanity)}"
            )
            if st == 200:
                d = json.loads(body).get("response") or {}
                if d.get("success") == 1:
                    steamid64 = d.get("steamid") or ""
        if steamid64:
            st, body = http_get(
                f"https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/"
                f"?key={urllib.parse.quote(api_key)}&steamid={steamid64}"
                f"&include_appinfo=1&include_played_free_games=1&format=json"
            )
            if st == 200:
                raw = (json.loads(body).get("response") or {}).get("games") or []
                return [
                    {
                        "appid": int(g["appid"]),
                        "name": (g.get("name") or "").strip(),
                        "playtimeMinutes": int(g.get("playtime_forever") or 0),
                    }
                    for g in raw
                ]

    # Public profile XML (no API key required!)
    url = (
        f"https://steamcommunity.com/profiles/{steamid64}/games?tab=all&xml=1"
        if steamid64
        else f"https://steamcommunity.com/id/{urllib.parse.quote(vanity)}/games?tab=all&xml=1"
    )
    st, xml_text = http_get(url, timeout=25)
    if st != 200 or "<games>" not in xml_text:
        # Also try rgGames embedded JSON on /games/?tab=all HTML page
        html_url = (
            f"https://steamcommunity.com/profiles/{steamid64}/games/?tab=all"
            if steamid64
            else f"https://steamcommunity.com/id/{urllib.parse.quote(vanity)}/games/?tab=all"
        )
        st2, html_text = http_get(html_url, timeout=25)
        m = re.search(r'data-profile-gameslist="([^"]+)"', html_text)
        if st2 == 200 and m:
            blob = json.loads(html.unescape(m.group(1)))
            rg = blob.get("rgGames") or []
            if rg:
                return [
                    {
                        "appid": int(g["appid"]),
                        "name": (g.get("name") or "").strip(),
                        "playtimeMinutes": int(g.get("playtime_forever") or 0),
                    }
                    for g in rg
                ]
        raise RuntimeError(f"Steam games list not publicly accessible (XML HTTP {st}). Check Game Details privacy or pass --api-key / use logged-in browser.")

    root = ET.fromstring(xml_text)
    out = []
    for g_el in root.findall(".//games/game"):
        aid_el = g_el.find("appID")
        name_el = g_el.find("name")
        hrs_el = g_el.find("hoursOnRecord")
        if aid_el is None or not aid_el.text:
            continue
        mins = 0
        if hrs_el is not None and hrs_el.text:
            try:
                mins = int(round(float(hrs_el.text.replace(",", "")) * 60))
            except Exception:
                pass
        out.append({
            "appid": int(aid_el.text.strip()),
            "name": (name_el.text or "").strip() if name_el is not None else "",
            "playtimeMinutes": mins,
        })
    return out


def fetch_steam_prices_batch(appids: list[int], country: str = "ph") -> dict[int, dict[str, Any]]:
    results: dict[int, dict[str, Any]] = {}
    unique_ids = sorted({int(a) for a in appids if a})
    for i in range(0, len(unique_ids), 35):
        chunk = unique_ids[i : i + 35]
        ids_str = ",".join(str(x) for x in chunk)
        st, body = http_get(
            f"https://store.steampowered.com/api/appdetails?appids={ids_str}&cc={country}&filters=price_overview",
            timeout=25,
        )
        if st == 200:
            try:
                data = json.loads(body)
            except Exception:
                data = {}
            for aid in chunk:
                row = data.get(str(aid)) or {}
                if not row.get("success"):
                    continue
                d = row.get("data")
                if isinstance(d, dict) and isinstance(d.get("price_overview"), dict):
                    po = d["price_overview"]
                    init_p = po.get("initial") or po.get("final") or 0
                    results[aid] = {
                        "retailPhp": round(init_p / 100.0, 2),
                        "currentPhp": round((po.get("final") or init_p) / 100.0, 2),
                        "isFreeToPlay": False,
                    }
                elif isinstance(d, list) and len(d) == 0:
                    # Could be F2P or delisted; verify individually only if needed
                    results[aid] = {"retailPhp": 0.0, "isFreeToPlay": True}
        time.sleep(0.18)
    return results


def fetch_steam_storebrowse_batch(appids: list[int], country: str = "PH") -> dict[int, dict[str, Any]]:
    """Batch-fetch developer, publisher, and release year for up to 80 appids per call."""
    out: dict[int, dict[str, Any]] = {}
    unique_ids = sorted({int(a) for a in appids if a})
    for i in range(0, len(unique_ids), 80):
        chunk = unique_ids[i : i + 80]
        payload = json.dumps({
            "ids": [{"appid": a} for a in chunk],
            "context": {"language": "english", "country_code": country},
            "data_request": {"include_basic_info": True, "include_release": True},
        })
        st, body = http_get(
            "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=" + urllib.parse.quote(payload),
            timeout=25,
        )
        if st != 200:
            continue
        try:
            items = (json.loads(body).get("response") or {}).get("store_items") or []
        except Exception:
            items = []
        for it in items:
            aid = it.get("appid")
            if not aid:
                continue
            bi = it.get("basic_info") or {}
            devs = [x.get("name", "").strip() for x in (bi.get("developers") or []) if x.get("name")]
            pubs = [x.get("name", "").strip() for x in (bi.get("publishers") or []) if x.get("name")]
            rel_ts = (it.get("release") or {}).get("steam_release_date")
            rel_yr = datetime.fromtimestamp(rel_ts, timezone.utc).year if isinstance(rel_ts, (int, float)) and rel_ts > 0 else None
            out[int(aid)] = {
                "developer": ", ".join(devs[:2]),
                "publisher": ", ".join(pubs[:2]),
                "releaseYear": rel_yr,
            }
        time.sleep(0.12)
    return out


def fetch_steam_basic_meta(appid: int, country: str = "ph") -> dict[str, Any]:
    st, body = http_get(
        f"https://store.steampowered.com/api/appdetails?appids={appid}&cc={country}&filters=basic,developers,release_date,price_overview",
        timeout=15,
    )
    if st != 200:
        return {}
    try:
        row = (json.loads(body).get(str(appid)) or {})
        if not row.get("success") or not isinstance(row.get("data"), dict):
            return {}
        return row["data"]
    except Exception:
        return {}


def main() -> None:
    args = sys.argv[1:]
    if not args:
        print("Usage: py sync_steam.py <steamid64_or_vanity_or_url> [--api-key KEY] [--from-json FILE]")
        sys.exit(1)

    api_key = ""
    from_json = ""
    target_arg = ""
    i = 0
    while i < len(args):
        if args[i] == "--api-key" and i + 1 < len(args):
            api_key = args[i + 1]
            i += 2
        elif args[i] == "--from-json" and i + 1 < len(args):
            from_json = args[i + 1]
            i += 2
        else:
            if not target_arg:
                target_arg = args[i]
            i += 1

    if from_json:
        raw_in = json.loads(Path(from_json).read_text(encoding="utf-8"))
        steam_games = raw_in if isinstance(raw_in, list) else raw_in.get("games", [])
    else:
        sid64, vanity = parse_steam_target(target_arg)
        steam_games = fetch_steam_owned(sid64, vanity, api_key)

    # Filter out obvious soundtracks / tools / test servers if any
    filtered = [
        g for g in steam_games
        if not re.search(r"\b(dedicated server|sdk|soundtrack|playtest|public test|test server|benchmark)\b", g.get("name") or "", re.I)
    ]
    print(f"Found {len(filtered)} Steam games (from {len(steam_games)} total). Fetching PH prices and metadata...", flush=True)
    all_aids = [g["appid"] for g in filtered]
    prices = fetch_steam_prices_batch(all_aids, country="ph")
    meta_map = fetch_steam_storebrowse_batch(all_aids, country="PH")

    # Double-check entries that came back as empty price_overview (distinguish real F2P vs delisted paid)
    raw_lib = json.loads(LIBRARY_PATH.read_text(encoding="utf-8")) if LIBRARY_PATH.is_file() else {"games": []}
    games: list[dict[str, Any]] = raw_lib.get("games", []) if isinstance(raw_lib, dict) else raw_lib

    ts = now_iso()
    added = 0
    updated = 0
    priced_cnt = 0
    f2p_cnt = 0

    for sg in filtered:
        aid = int(sg["appid"])
        title = (sg.get("name") or f"Steam App {aid}").strip()
        pinfo = prices.get(aid) or {}
        retail = pinfo.get("retailPhp")
        is_f2p = bool(pinfo.get("isFreeToPlay"))
        if retail and retail > 0:
            priced_cnt += 1
        elif is_f2p:
            f2p_cnt += 1

        cover = f"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{aid}/library_600x900_2x.jpg"
        ext_id = f"steam:PC:{aid}"
        nt = normalize_title(title)

        target = None
        for g in games:
            if any(o.get("externalId") == ext_id for o in (g.get("ownerships") or [])):
                target = g
                break
        if not target and nt:
            target = next((g for g in games if normalize_title(g.get("title") or "") == nt), None)

        play_mins = int(sg.get("playtimeMinutes") or 0)
        inferred_status = "Not Played"
        smeta = meta_map.get(aid) or {}
        dev = smeta.get("developer") or ""
        pub = smeta.get("publisher") or ""
        rel_yr = smeta.get("releaseYear")

        if not target:
            target = {
                "id": str(uuid.uuid4()),
                "title": title,
                "status": inferred_status,
                "coverUrl": cover,
                "developer": dev,
                "publisher": pub,
                "releaseYear": rel_yr,
                "retailPricePhp": retail if (retail and retail > 0) else None,
                "dlcSpendPhp": 0.0,
                "isFreeToPlay": bool(is_f2p and not (retail and retail > 0)),
                "priceSource": "steam_store" if pinfo else "",
                "priceManual": False,
                "notes": "",
                "ownerships": [{
                    "store": "Steam",
                    "category": "PC",
                    "externalId": ext_id,
                    "acquiredAt": None,
                    "retailPricePhp": retail,
                    "dlcSpendPhp": 0.0,
                    "isFreeToPlay": is_f2p,
                    "playtimeMinutes": play_mins,
                }],
                "createdAt": ts,
                "updatedAt": ts,
            }
            games.append(target)
            added += 1
        else:
            if not target.get("coverUrl"):
                target["coverUrl"] = cover
            if not target.get("developer") and dev:
                target["developer"] = dev
            if not target.get("publisher") and pub:
                target["publisher"] = pub
            if not target.get("releaseYear") and rel_yr:
                target["releaseYear"] = rel_yr
            owns = target.setdefault("ownerships", [])
            mo = next((o for o in owns if o.get("externalId") == ext_id or (o.get("store") == "Steam" and o.get("category") == "PC")), None)
            if mo:
                mo["externalId"] = ext_id
                if retail is not None and (not mo.get("retailPricePhp") or retail > 0):
                    mo["retailPricePhp"] = retail
                mo["isFreeToPlay"] = is_f2p if retail in (None, 0.0) else False
                if play_mins > (mo.get("playtimeMinutes") or 0):
                    mo["playtimeMinutes"] = play_mins
            else:
                owns.append({
                    "store": "Steam",
                    "category": "PC",
                    "externalId": ext_id,
                    "acquiredAt": None,
                    "retailPricePhp": retail,
                    "dlcSpendPhp": 0.0,
                    "isFreeToPlay": is_f2p,
                    "playtimeMinutes": play_mins,
                })
            if not target.get("priceManual") and retail and retail > (target.get("retailPricePhp") or 0):
                target["retailPricePhp"] = retail
                target["priceSource"] = "steam_store"
                target["isFreeToPlay"] = False
            target["updatedAt"] = ts
            updated += 1

    tmp = LIBRARY_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"version": 1, "updatedAt": now_iso(), "games": games}, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(LIBRARY_PATH)

    total_worth = sum((g.get("retailPricePhp") or 0.0) + (g.get("dlcSpendPhp") or 0.0) for g in games)
    print(
        f"STEAM_SYNC_DONE\n"
        f"  Steam games synced: {len(filtered)} (added {added}, merged/updated {updated}, priced {priced_cnt}, f2p {f2p_cnt})\n"
        f"  Total consolidated unique games: {len(games)}\n"
        f"  Total consolidated unique worth: PHP {total_worth:,.2f}",
        flush=True,
    )


if __name__ == "__main__":
    main()
