"""Agent-side helper CLI to sync Epic Games Store (PC + Mobile) + PH PHP prices
directly into %LOCALAPPDATA%\\GamesVault\\library.json.

Credentials live ONLY locally at %LOCALAPPDATA%\\GamesVault\\secrets\\epic_device_auth.json
(never inside any git repository).
"""

from __future__ import annotations

import base64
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
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DATA_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "GamesVault"
SECRETS_DIR = DATA_DIR / "secrets"
SECRETS_DIR.mkdir(parents=True, exist_ok=True)
DEVICE_AUTH_PATH = SECRETS_DIR / "epic_device_auth.json"
LIBRARY_PATH = DATA_DIR / "library.json"

CLIENTS = {
    "launcherAppClient2": (
        "34a02cf8f4414e29b15921876da36f9a",
        "daafbccc737745039dffe53d94fc76cf",
    ),
    "fortniteAndroidGameClient": (
        "3f69e56c7649492c8cc29f1af08a8a12",
        "b51ee9cb12234f50a69efa67ef53812e",
    ),
    "fortniteIOSGameClient": (
        "3446cd72694c4a4485d81b77adbb2141",
        "9209d4a5e25a457fb9b07489d313b41a",
    ),
}

ACCOUNT_HOST = "https://account-public-service-prod.ol.epicgames.com"
LIBRARY_HOST = "https://library-service.live.use1a.on.epicgames.com"
CATALOG_HOST = "https://catalog-public-service-prod06.ol.epicgames.com"
UA = "UELauncher/17.0.0-37752568+++Portal+Release-Live Windows/10.0.22631.1.256.64bit"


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


def basic_auth(client_name: str) -> str:
    cid, csec = CLIENTS[client_name]
    return "Basic " + base64.b64encode(f"{cid}:{csec}".encode()).decode("ascii")


def http_json(method: str, url: str, headers=None, form=None, ua=UA, timeout=20):
    hdrs = {"User-Agent": ua, "Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    data = None
    if form is not None:
        data = urllib.parse.urlencode(form).encode("utf-8")
        hdrs["Content-Type"] = "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": raw[:200]}
    except Exception as e:
        return 0, {"error": str(e)}


def get_launcher_token() -> str:
    saved = json.loads(DEVICE_AUTH_PATH.read_text(encoding="utf-8"))
    client = saved["client"]
    st, tok = http_json(
        "POST",
        f"{ACCOUNT_HOST}/account/api/oauth/token",
        headers={"Authorization": basic_auth(client)},
        form={
            "grant_type": "device_auth",
            "account_id": saved["account_id"],
            "device_id": saved["device_id"],
            "secret": saved["secret"],
        },
    )
    if st != 200 or not tok.get("access_token"):
        raise RuntimeError(f"device_auth failed ({st}): {tok}")
    if client == "launcherAppClient2":
        return tok["access_token"]
    st2, ex = http_json(
        "GET",
        f"{ACCOUNT_HOST}/account/api/oauth/exchange",
        headers={"Authorization": f"Bearer {tok['access_token']}"},
    )
    if st2 != 200 or not ex.get("code"):
        raise RuntimeError(f"exchange_code failed ({st2})")
    st3, ltok = http_json(
        "POST",
        f"{ACCOUNT_HOST}/account/api/oauth/token",
        headers={"Authorization": basic_auth("launcherAppClient2")},
        form={"grant_type": "exchange_code", "exchange_code": ex["code"]},
    )
    if st3 != 200 or not ltok.get("access_token"):
        raise RuntimeError(f"launcher swap failed ({st3})")
    return ltok["access_token"]


def fetch_library_platform(token: str, platform: str) -> list[dict[str, Any]]:
    records = []
    cursor = None
    for _ in range(100):
        params = {"includeMetadata": "true", "platform": platform}
        if cursor:
            params["cursor"] = cursor
        st, d = http_json(
            "GET",
            f"{LIBRARY_HOST}/library/api/public/items?{urllib.parse.urlencode(params)}",
            headers={"Authorization": f"Bearer {token}"},
        )
        if st != 200 or not isinstance(d, dict):
            break
        records.extend(d.get("records") or [])
        cursor = (d.get("responseMetadata") or {}).get("nextCursor")
        if not cursor:
            break
    return records


def fetch_android_discover_prices(country: str = "PH") -> tuple[dict[str, Any], dict[str, Any]]:
    by_title: dict[str, Any] = {}
    by_sandbox: dict[str, Any] = {}
    st, d = http_json(
        "GET",
        f"https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home"
        f"?count=10&country={country}&locale=en&platform=android&start=0&store=EGS",
        ua="EpicGamesLauncher/17.0.0",
    )
    if st != 200 or not isinstance(d, dict):
        return by_title, by_sandbox

    for sec in d.get("data") or []:
        is_f2p_sec = "free-to-play" in str(sec.get("title") or "").lower()
        for off in sec.get("offers") or []:
            c = off.get("content") or {}
            title = (c.get("title") or "").strip()
            if not title:
                continue
            purchases = c.get("purchase") or []
            sb = None
            retail = None
            is_f2p = is_f2p_sec
            for p in purchases:
                pp = p.get("purchasePayload") or {}
                if pp.get("sandboxId"):
                    sb = pp["sandboxId"]
                disc = p.get("discount") or {}
                dec = (p.get("price") or {}).get("decimalPrice")
                if disc.get("discountAmountDisplay") == "-100%":
                    m = re.search(r"([0-9][0-9,]*(?:\.[0-9]+)?)", str(disc.get("originalPriceDisplay") or ""))
                    if m:
                        retail = round(float(m.group(1).replace(",", "")), 2)
                        is_f2p = False
                elif isinstance(dec, (int, float)) and dec > 0:
                    retail = max(retail or 0.0, round(float(dec), 2))
                    is_f2p = False
            cover = ""
            media = c.get("media") or {}
            for k in ("card3x4", "card16x9", "icon"):
                if isinstance(media.get(k), dict) and media[k].get("imageSrc"):
                    cover = media[k]["imageSrc"]
                    break
            if retail is None and purchases and all(((p.get("price") or {}).get("decimalPrice") or 0) == 0 and not p.get("discount") for p in purchases):
                is_f2p = True
            rec = {"retailPhp": retail if retail is not None else (0.0 if is_f2p else None), "isFreeToPlay": is_f2p and not retail, "coverUrl": cover}
            nt = normalize_title(title)
            if nt not in by_title or (rec["retailPhp"] or 0) > (by_title[nt].get("retailPhp") or 0):
                by_title[nt] = rec
            if sb and (sb not in by_sandbox or (rec["retailPhp"] or 0) > (by_sandbox[sb].get("retailPhp") or 0)):
                by_sandbox[sb] = rec
    return by_title, by_sandbox


def pick_epic_offer_price(offers: list[dict[str, Any]], cid: str, title: str) -> tuple[float | None, bool]:
    if not isinstance(offers, list) or not offers:
        return None, False

    def score(off: dict[str, Any]) -> int:
        ids = [x.get("id") for x in (off.get("items") or []) if isinstance(x, dict)]
        exact = 1 if cid in ids else 0
        ot = off.get("offerType") or ""
        if ot in ("ADD_ON", "DLC", "DIGITAL_EXTRA", "CONSUMABLE", "VIRTUAL_CURRENCY") and not exact:
            return -1
        is_base = 2 if ot == "BASE_GAME" else (1 if ot == "EDITION" else 0)
        cur = 1 if off.get("currencyCode") == "PHP" else 0
        hp = 1 if isinstance(off.get("price"), (int, float)) and off["price"] > 0 else 0
        tm = 1 if normalize_title(off.get("title") or "") == normalize_title(title) else 0
        return cur * 10 + exact * 6 + is_base * 4 + tm * 3 + hp * 2

    cands = sorted([o for o in offers if isinstance(o, dict)], key=score, reverse=True)
    for off in cands:
        if score(off) < 0 or off.get("currencyCode") != "PHP":
            continue
        p = off.get("price")
        if isinstance(p, (int, float)):
            if p > 0:
                return round(p / 100.0, 2), False
            if off.get("offerType") == "BASE_GAME":
                return 0.0, True
    return None, False


def steam_fallback_price(title: str) -> tuple[float | None, bool]:
    st, d = http_json(
        "GET",
        f"https://store.steampowered.com/api/storesearch/?term={urllib.parse.quote(title)}&l=english&cc=ph",
        ua="Mozilla/5.0",
        timeout=12,
    )
    if st != 200 or not isinstance(d, dict):
        return None, False
    items = d.get("items") or []
    nt = normalize_title(title)
    best = next((it for it in items[:5] if normalize_title(it.get("name") or "") == nt), None)
    if not best and items:
        fnt = normalize_title(items[0].get("name") or "")
        if nt and (nt in fnt or fnt in nt):
            best = items[0]
    if not best:
        return None, False
    po = best.get("price") or {}
    raw = po.get("initial") or po.get("final")
    if isinstance(raw, (int, float)) and raw > 0:
        return round(raw / 100.0, 2), False
    return None, False


def main() -> None:
    use_steam_fallback = "--no-steam-fallback" not in sys.argv
    token = get_launcher_token()
    print("Authenticated Epic headlessly via device_auth.", flush=True)

    with ThreadPoolExecutor(max_workers=5) as ex:
        f_win = ex.submit(fetch_library_platform, token, "Windows")
        f_mac = ex.submit(fetch_library_platform, token, "Mac")
        f_and = ex.submit(fetch_library_platform, token, "Android")
        f_ios = ex.submit(fetch_library_platform, token, "IOS")
        f_mob = ex.submit(fetch_android_discover_prices, "PH")
        win_recs = f_win.result()
        mac_recs = f_mac.result()
        and_recs = f_and.result()
        ios_recs = f_ios.result()
        mob_by_title, mob_by_sb = f_mob.result()

    entries: dict[tuple[str, str, str], dict[str, Any]] = {}
    ns_to_ids: dict[str, set[str]] = defaultdict(set)
    for cat_label, recs in (("PC", win_recs + mac_recs), ("Mobile", and_recs + ios_recs)):
        for r in recs:
            ns, cid = r.get("namespace") or "", r.get("catalogItemId") or ""
            if not ns or not cid or r.get("recordType") == "ADD_ON":
                continue
            ns_to_ids[ns].add(cid)
            key = (cat_label, ns, cid)
            if key not in entries:
                entries[key] = {
                    "category": cat_label,
                    "namespace": ns,
                    "catalogItemId": cid,
                    "acquisitionDate": r.get("acquisitionDate"),
                    "appName": r.get("appName") or "",
                }

    # Resolve catalog metadata concurrently
    tasks = []
    for ns, id_set in ns_to_ids.items():
        ids = sorted(id_set)
        for i in range(0, len(ids), 50):
            tasks.append((ns, ids[i : i + 50]))

    def fetch_cat(ns, chunk):
        qs = "&".join(f"id={urllib.parse.quote(cid)}" for cid in chunk) + "&includeMainGameDetails=true"
        return ns, http_json("GET", f"{CATALOG_HOST}/catalog/api/shared/namespace/{urllib.parse.quote(ns)}/bulk/items?{qs}", headers={"Authorization": f"Bearer {token}"})

    catalog: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=16) as ex:
        for ns, (st, d) in ex.map(lambda t: fetch_cat(*t), tasks):
            if st == 200 and isinstance(d, dict):
                for cid, item in d.items():
                    catalog[f"{ns}:{cid}"] = item

    valid = []
    valid_ns = set()
    for (_cl, ns, cid), rec in entries.items():
        cat = catalog.get(f"{ns}:{cid}") or {}
        cats = {c.get("path", "") for c in (cat.get("categories") or []) if isinstance(c, dict)}
        if any(c in cats for c in ("engines", "assets", "plugins", "addons", "addons/durable", "addons/consumable", "hidden")):
            continue
        if cat.get("mainGameItem"):
            continue
        if not (cats & {"games", "games/edition/base", "applications"}):
            continue
        title = (cat.get("title") or rec["appName"] or "").strip()
        if not title or re.search(r"\b(public testing|test server|pts|experimental|pre-game editor|resource archiver|modkit|dev kit|dedicated server)\b", title, re.I):
            continue
        valid.append((rec, cat))
        valid_ns.add(ns)

    print(f"Fetching Epic PH offer prices across {len(valid_ns)} namespaces...", flush=True)
    offers_by_ns: dict[str, list[dict[str, Any]]] = {}

    def fetch_offers(ns):
        st, d = http_json("GET", f"{CATALOG_HOST}/catalog/api/shared/namespace/{urllib.parse.quote(ns)}/offers?country=PH&count=50", headers={"Authorization": f"Bearer {token}"}, timeout=15)
        return ns, (d.get("elements") or [] if st == 200 and isinstance(d, dict) else [])

    with ThreadPoolExecutor(max_workers=16) as ex:
        for ns, els in ex.map(fetch_offers, valid_ns):
            offers_by_ns[ns] = els

    # Load existing library.json to merge cleanly
    raw = json.loads(LIBRARY_PATH.read_text(encoding="utf-8")) if LIBRARY_PATH.is_file() else {"games": []}
    games: list[dict[str, Any]] = raw.get("games", []) if isinstance(raw, dict) else raw

    ts = now_iso()
    added = 0
    updated = 0
    pc_cnt = 0
    mob_cnt = 0
    unpriced_games = []

    for rec, cat in valid:
        cat_label = rec["category"]
        ns, cid = rec["namespace"], rec["catalogItemId"]
        title = (cat.get("title") or rec["appName"]).strip()
        imgs = {img.get("type"): img.get("url") for img in (cat.get("keyImages") or []) if isinstance(img, dict) and img.get("type") and img.get("url")}
        cover = imgs.get("DieselGameBoxTall") or imgs.get("OfferImageTall") or imgs.get("DieselGameBox") or imgs.get("Thumbnail") or ""

        retail_php = None
        is_f2p = False
        psrc = ""
        if cat_label == "Mobile":
            mob_cnt += 1
            mi = mob_by_sb.get(ns) or mob_by_title.get(normalize_title(title))
            if mi:
                retail_php = mi.get("retailPhp")
                is_f2p = bool(mi.get("isFreeToPlay"))
                psrc = "epic_android"
                if not cover and mi.get("coverUrl"):
                    cover = mi["coverUrl"]
            if retail_php is None:
                pv, pf = pick_epic_offer_price(offers_by_ns.get(ns) or [], cid, title)
                if pv is not None:
                    retail_php, is_f2p, psrc = pv, pf, "epic_catalog"
        else:
            pc_cnt += 1
            pv, pf = pick_epic_offer_price(offers_by_ns.get(ns) or [], cid, title)
            if pv is not None:
                retail_php, is_f2p, psrc = pv, pf, "epic_catalog"

        rel_year = None
        m_yr = re.match(r"(\d{4})", cat.get("creationDate") or "")
        if m_yr:
            rel_year = int(m_yr.group(1))

        ext_id = f"epic:{cat_label}:{ns}:{cid}"
        nt = normalize_title(title)
        target = None
        for g in games:
            if any(o.get("externalId") == ext_id for o in (g.get("ownerships") or [])):
                target = g
                break
        if not target and nt:
            target = next((g for g in games if normalize_title(g.get("title") or "") == nt), None)

        ca = cat.get("customAttributes") or {}
        dev_name = ((ca.get("developerName") or {}).get("value") or cat.get("developer") or "").strip()
        ns_offers = offers_by_ns.get(ns) or []
        seller_pub = next(((o.get("seller") or {}).get("name") for o in ns_offers if isinstance(o, dict) and (o.get("seller") or {}).get("name")), "")
        pub_name = ((ca.get("publisherName") or {}).get("value") or seller_pub or dev_name).strip()

        if not target:
            target = {
                "id": str(uuid.uuid4()),
                "title": title,
                "status": "Not Played",
                "coverUrl": cover,
                "developer": dev_name,
                "publisher": pub_name,
                "releaseYear": rel_year,
                "retailPricePhp": retail_php if (retail_php and retail_php > 0) else None,
                "dlcSpendPhp": 0.0,
                "isFreeToPlay": bool(is_f2p and not (retail_php and retail_php > 0)),
                "priceSource": psrc if retail_php is not None else "",
                "priceManual": False,
                "notes": "",
                "ownerships": [{
                    "store": "Epic Games",
                    "category": cat_label,
                    "externalId": ext_id,
                    "acquiredAt": rec.get("acquisitionDate"),
                    "retailPricePhp": retail_php,
                    "dlcSpendPhp": 0.0,
                    "isFreeToPlay": is_f2p,
                    "playtimeMinutes": 0,
                }],
                "createdAt": ts,
                "updatedAt": ts,
            }
            games.append(target)
            added += 1
        else:
            if not target.get("coverUrl") and cover:
                target["coverUrl"] = cover
            if not target.get("developer") and dev_name:
                target["developer"] = dev_name
            if not target.get("publisher") and pub_name:
                target["publisher"] = pub_name
            if not target.get("releaseYear") and rel_year:
                target["releaseYear"] = rel_year
            owns = target.setdefault("ownerships", [])
            mo = next((o for o in owns if o.get("externalId") == ext_id or (o.get("store") == "Epic Games" and o.get("category") == cat_label)), None)
            if mo:
                mo["externalId"] = ext_id
                if rec.get("acquisitionDate") and not mo.get("acquiredAt"):
                    mo["acquiredAt"] = rec["acquisitionDate"]
                if retail_php is not None and (not mo.get("retailPricePhp") or retail_php > 0):
                    mo["retailPricePhp"] = retail_php
                mo["isFreeToPlay"] = is_f2p if retail_php in (None, 0.0) else False
            else:
                owns.append({
                    "store": "Epic Games",
                    "category": cat_label,
                    "externalId": ext_id,
                    "acquiredAt": rec.get("acquisitionDate"),
                    "retailPricePhp": retail_php,
                    "dlcSpendPhp": 0.0,
                    "isFreeToPlay": is_f2p,
                    "playtimeMinutes": 0,
                })
            if not target.get("priceManual") and retail_php and retail_php > (target.get("retailPricePhp") or 0):
                target["retailPricePhp"] = retail_php
                target["priceSource"] = psrc
                target["isFreeToPlay"] = False
            target["updatedAt"] = ts
            updated += 1

        if not target.get("priceManual") and not (target.get("retailPricePhp") and target["retailPricePhp"] > 0) and not target.get("isFreeToPlay"):
            unpriced_games.append(target)

    # Optional Steam PH fallback for any remaining unpriced games (e.g. regional/delisted Epic offers)
    steam_filled = 0
    if use_steam_fallback and unpriced_games:
        seen_ids = set()
        uniq_unpriced = []
        for g in unpriced_games:
            if g["id"] not in seen_ids:
                seen_ids.add(g["id"])
                uniq_unpriced.append(g)
        print(f"Checking Steam PH fallback for {len(uniq_unpriced)} remaining unpriced games...", flush=True)
        for g in uniq_unpriced:
            sp, sf2p = steam_fallback_price(g["title"])
            if sp and sp > 0:
                g["retailPricePhp"] = sp
                g["priceSource"] = "steam_fallback"
                g["isFreeToPlay"] = False
                for o in g.get("ownerships") or []:
                    if not o.get("retailPricePhp"):
                        o["retailPricePhp"] = sp
                steam_filled += 1
            time.sleep(0.12)

    tmp = LIBRARY_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"version": 1, "updatedAt": now_iso(), "games": games}, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(LIBRARY_PATH)

    total_worth = sum((g.get("retailPricePhp") or 0.0) + (g.get("dlcSpendPhp") or 0.0) for g in games)
    priced = sum(1 for g in games if (g.get("retailPricePhp") or 0.0) > 0)
    f2p = sum(1 for g in games if g.get("isFreeToPlay") and not (g.get("retailPricePhp") or 0.0))
    print(
        f"DONE! Library saved to {LIBRARY_PATH}\n"
        f"  Epic synced: {pc_cnt} PC + {mob_cnt} Mobile (added {added}, updated {updated}, steam_fallback {steam_filled})\n"
        f"  Unique games: {len(games)} | Priced: {priced} | F2P: {f2p} | Unpriced: {len(games) - priced - f2p}\n"
        f"  Total Unique Worth: PHP {total_worth:,.2f}",
        flush=True,
    )


if __name__ == "__main__":
    main()
