"""Games Vault pure local database server.

Lightweight stdlib-only Python HTTP server (launched embedded by GamesVault.exe)
serving a local JSON consolidated games database (%LOCALAPPDATA%\\GamesVault\\library.json)
with multi-platform ownership, PC/Mobile separation, and PHP worth analytics.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import time
import urllib.parse
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "GamesVault"
DATA_DIR.mkdir(parents=True, exist_ok=True)

LIBRARY_PATH = DATA_DIR / "library.json"
PREFS_PATH = DATA_DIR / "prefs.json"
SUBS_PATH = DATA_DIR / "subscriptions.json"

DATA_LOCK = threading.RLock()
SERVER_REF: ThreadingHTTPServer | None = None

PC_STORES = [
    "Steam",
    "Epic Games",
    "Microsoft Store",
    "Ubisoft Connect",
    "EA App",
    "Amazon Games",
    "Stove",
    "itch.io",
    "GOG",
    "Indiegala",
    "Humble Bundle",
    "Meta Quest",
    "Web",
    "Other PC",
]

MOBILE_STORES = [
    "Epic Games",
    "Google Play",
    "Galaxy Store",
    "App Store",
    "Other Mobile",
]

STATUS_OPTIONS = [
    "Not Played",
    "Not Completed",
    "Completed",
    "Live/Sandbox",
    "EOS",
    "Non-game",
]


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def safe_float(val: Any) -> float | None:
    if val is None or val == "":
        return None
    try:
        return round(max(0.0, float(val)), 2)
    except Exception:
        return None


def read_json(path: Path, default: Any) -> Any:
    if not path.is_file():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json_atomic(path: Path, data: Any) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def load_prefs() -> dict[str, Any]:
    with DATA_LOCK:
        raw = read_json(PREFS_PATH, {})
        worth_mode = raw.get("worthMode") if isinstance(raw, dict) else "unique"
        if worth_mode not in ("unique", "copies"):
            worth_mode = "unique"
        return {
            "currency": "PHP",
            "worthMode": worth_mode,
            "stores": {"pc": PC_STORES, "mobile": MOBILE_STORES},
            "statuses": STATUS_OPTIONS,
            "dataDir": str(DATA_DIR),
            "libraryPath": str(LIBRARY_PATH),
        }


def save_prefs(worth_mode: str) -> dict[str, Any]:
    with DATA_LOCK:
        write_json_atomic(PREFS_PATH, {"worthMode": worth_mode})
    return load_prefs()


def load_subscriptions() -> dict[str, Any]:
    with DATA_LOCK:
        raw = read_json(SUBS_PATH, {"googlePlay": []})
        if not isinstance(raw, dict):
            return {"googlePlay": []}
        gp = raw.get("googlePlay")
        return {"googlePlay": gp if isinstance(gp, list) else []}


def load_library() -> list[dict[str, Any]]:
    with DATA_LOCK:
        raw = read_json(LIBRARY_PATH, {"games": []})
        if isinstance(raw, list):
            return raw
        games = raw.get("games") if isinstance(raw, dict) else []
        return games if isinstance(games, list) else []


def save_library(games: list[dict[str, Any]]) -> None:
    with DATA_LOCK:
        write_json_atomic(
            LIBRARY_PATH,
            {"version": 1, "updatedAt": now_iso(), "games": games},
        )


def compute_game_valuation(game: dict[str, Any], worth_mode: str = "unique") -> dict[str, Any]:
    ownerships = game.get("ownerships") or []
    is_f2p = bool(game.get("isFreeToPlay"))

    own_retail_vals = [
        v
        for o in ownerships
        if not o.get("isFreeToPlay")
        for v in (safe_float(o.get("retailPricePhp")),)
        if v is not None and v > 0
    ]
    top_retail = safe_float(game.get("retailPricePhp"))

    if is_f2p and not own_retail_vals and (top_retail is None or top_retail == 0):
        retail_unique = 0.0
        retail_copies = 0.0
    else:
        if top_retail is not None and top_retail > 0:
            retail_unique = top_retail
        elif own_retail_vals:
            retail_unique = max(own_retail_vals)
        else:
            retail_unique = 0.0

        if own_retail_vals:
            if len(ownerships) <= 1 and top_retail is not None:
                retail_copies = top_retail
            else:
                retail_copies = round(sum(own_retail_vals), 2)
        else:
            retail_copies = retail_unique

    own_dlc_sum = sum(safe_float(o.get("dlcSpendPhp")) or 0.0 for o in ownerships)
    dlc = safe_float(game.get("dlcSpendPhp"))
    eff_dlc = round(dlc if dlc is not None else own_dlc_sum, 2)

    eff_retail = retail_copies if worth_mode == "copies" else retail_unique
    eff_worth = round(eff_retail + eff_dlc, 2)

    all_f2p = bool(ownerships) and all(bool(o.get("isFreeToPlay")) for o in ownerships)
    if is_f2p or all_f2p:
        price_state = "f2p"
    elif eff_retail > 0:
        price_state = "priced"
    else:
        price_state = "unpriced"

    categories = sorted({o.get("category", "PC") for o in ownerships if o.get("category")})
    playtime_mins = sum(int(o.get("playtimeMinutes") or 0) for o in ownerships)
    store_worth: dict[str, float] = {}
    for o in ownerships:
        skey = f"{o.get('store') or 'Other PC'}|{o.get('category') or 'PC'}"
        cr = safe_float(o.get("retailPricePhp"))
        if cr is None and not o.get("isFreeToPlay"):
            cr = retail_unique
        cd = safe_float(o.get("dlcSpendPhp")) or 0.0
        store_worth[skey] = round(store_worth.get(skey, 0.0) + (cr or 0.0) + cd, 2)

    return {
        "retailPhp": eff_retail,
        "retailUniquePhp": retail_unique,
        "retailCopiesPhp": retail_copies,
        "dlcPhp": eff_dlc,
        "worthPhp": eff_worth,
        "priceState": price_state,
        "categories": categories,
        "playtimeMinutes": playtime_mins,
        "storeWorth": store_worth,
    }


def compute_stats(games: list[dict[str, Any]], worth_mode: str = "unique") -> dict[str, Any]:
    total_worth = 0.0
    total_retail = 0.0
    total_dlc = 0.0
    priced_count = 0
    unpriced_count = 0
    f2p_count = 0

    pc_count = 0
    mobile_count = 0
    cross_count = 0
    pc_worth = 0.0
    mobile_worth = 0.0

    by_store: dict[str, dict[str, Any]] = {}
    by_status: dict[str, dict[str, Any]] = {}
    ranked: list[dict[str, Any]] = []

    for g in games:
        val = compute_game_valuation(g, worth_mode)
        total_worth += val["worthPhp"]
        total_retail += val["retailPhp"]
        total_dlc += val["dlcPhp"]

        if val["priceState"] == "priced":
            priced_count += 1
        elif val["priceState"] == "f2p":
            f2p_count += 1
        else:
            unpriced_count += 1

        cats = set(val["categories"])
        if "PC" in cats:
            pc_count += 1
        if "Mobile" in cats:
            mobile_count += 1
        if "PC" in cats and "Mobile" in cats:
            cross_count += 1

        ownerships = g.get("ownerships") or []
        seen_store_keys = set()
        for o in ownerships:
            store = o.get("store") or "Other PC"
            cat = o.get("category") or "PC"
            skey = f"{store}|{cat}"
            bucket = by_store.setdefault(
                skey,
                {
                    "key": skey,
                    "store": store,
                    "category": cat,
                    "label": f"{store} ({cat})" if store == "Epic Games" else store,
                    "count": 0,
                    "pricedCount": 0,
                    "worthPhp": 0.0,
                },
            )
            if skey not in seen_store_keys:
                bucket["count"] += 1
                seen_store_keys.add(skey)
            copy_retail = safe_float(o.get("retailPricePhp"))
            if copy_retail is None and not o.get("isFreeToPlay"):
                copy_retail = val["retailUniquePhp"]
            copy_retail = copy_retail or 0.0
            copy_dlc = safe_float(o.get("dlcSpendPhp")) or 0.0
            if copy_retail > 0:
                bucket["pricedCount"] += 1
            bucket["worthPhp"] += copy_retail + copy_dlc

            if cat == "PC":
                pc_worth += copy_retail + copy_dlc
            elif cat == "Mobile":
                mobile_worth += copy_retail + copy_dlc

        st = g.get("status") or "Not Played"
        sb = by_status.setdefault(st, {"status": st, "count": 0, "worthPhp": 0.0})
        sb["count"] += 1
        sb["worthPhp"] += val["worthPhp"]

        if val["worthPhp"] > 0:
            ranked.append({
                "id": g["id"],
                "title": g["title"],
                "coverUrl": g.get("coverUrl") or "",
                "worthPhp": val["worthPhp"],
                "retailPhp": val["retailPhp"],
                "dlcPhp": val["dlcPhp"],
                "status": st,
                "ownerships": [
                    {"store": o.get("store"), "category": o.get("category")}
                    for o in ownerships
                ],
            })

    ranked.sort(key=lambda x: (-x["worthPhp"], x["title"].lower()))
    store_list = sorted(
        ({**b, "worthPhp": round(b["worthPhp"], 2)} for b in by_store.values()),
        key=lambda x: (-x["worthPhp"], -x["count"], x["label"]),
    )
    status_list = [
        {
            "status": s,
            "count": by_status.get(s, {}).get("count", 0),
            "worthPhp": round(by_status.get(s, {}).get("worthPhp", 0.0), 2),
        }
        for s in STATUS_OPTIONS
    ]

    return {
        "worthMode": worth_mode,
        "totalGames": len(games),
        "totalWorthPhp": round(total_worth, 2),
        "totalRetailPhp": round(total_retail, 2),
        "totalDlcPhp": round(total_dlc, 2),
        "pricedCount": priced_count,
        "unpricedCount": unpriced_count,
        "f2pCount": f2p_count,
        "pcCount": pc_count,
        "mobileCount": mobile_count,
        "crossCount": cross_count,
        "pcWorthPhp": round(pc_worth, 2),
        "mobileWorthPhp": round(mobile_worth, 2),
        "byStore": store_list,
        "byStatus": status_list,
        "topValuable": ranked[:20],
    }


def sanitize_ownerships(raw_list: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_list, list):
        return []
    out = []
    for o in raw_list:
        if not isinstance(o, dict) or not str(o.get("store") or "").strip():
            continue
        out.append({
            "store": str(o["store"]).strip(),
            "category": "Mobile" if o.get("category") == "Mobile" else "PC",
            "externalId": str(o.get("externalId") or ""),
            "acquiredAt": o.get("acquiredAt"),
            "retailPricePhp": safe_float(o.get("retailPricePhp")),
            "dlcSpendPhp": safe_float(o.get("dlcSpendPhp")) or 0.0,
            "isFreeToPlay": bool(o.get("isFreeToPlay")),
            "playtimeMinutes": int(o.get("playtimeMinutes") or 0),
        })
    return out


class VaultHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        return

    def send_json(self, code: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def send_bytes(self, code: int, body: bytes, ctype: str) -> None:
        try:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}

    def do_GET(self) -> None:
        path = urllib.parse.urlsplit(self.path).path

        if path in ("/", "/index.html"):
            html_path = APP_DIR / "index.html"
            if html_path.is_file():
                self.send_bytes(200, html_path.read_bytes(), "text/html; charset=utf-8")
            else:
                self.send_json(404, {"error": "index.html missing"})
            return

        if path == "/api/state":
            prefs = load_prefs()
            worth_mode = prefs["worthMode"]
            games = load_library()
            enriched = [{**g, "_val": compute_game_valuation(g, worth_mode)} for g in games]
            stats = compute_stats(games, worth_mode)
            mtime = LIBRARY_PATH.stat().st_mtime if LIBRARY_PATH.is_file() else 0.0
            self.send_json(200, {
                "prefs": prefs,
                "stats": stats,
                "games": enriched,
                "subscriptions": load_subscriptions(),
                "libraryMtime": mtime,
            })
            return

        if path == "/api/mtime":
            mtime = LIBRARY_PATH.stat().st_mtime if LIBRARY_PATH.is_file() else 0.0
            self.send_json(200, {"libraryMtime": mtime})
            return

        if path == "/api/export":
            self.send_json(200, {
                "app": "GamesVault",
                "version": 1,
                "exportedAt": now_iso(),
                "games": load_library(),
            })
            return

        self.send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        body = self.read_json_body()

        if path == "/api/exit":
            self.send_json(200, {"ok": True})
            threading.Thread(target=_shutdown_server, daemon=True).start()
            return

        if path == "/api/prefs":
            wm = body.get("worthMode")
            if wm in ("unique", "copies"):
                prefs = save_prefs(wm)
                games = load_library()
                enriched = [{**g, "_val": compute_game_valuation(g, wm)} for g in games]
                mtime = LIBRARY_PATH.stat().st_mtime if LIBRARY_PATH.is_file() else 0.0
                self.send_json(200, {
                    "ok": True,
                    "prefs": prefs,
                    "stats": compute_stats(games, wm),
                    "games": enriched,
                    "libraryMtime": mtime,
                })
            else:
                self.send_json(400, {"error": "Invalid worthMode"})
            return

        if path == "/api/games":
            title = str(body.get("title") or "").strip()
            if not title:
                self.send_json(400, {"error": "Game title is required."})
                return
            owns = sanitize_ownerships(body.get("ownerships"))
            if not owns:
                self.send_json(400, {"error": "Select at least one platform."})
                return
            is_f2p = bool(body.get("isFreeToPlay"))
            retail_val = 0.0 if is_f2p else safe_float(body.get("retailPricePhp"))
            if is_f2p:
                for o in owns:
                    o["isFreeToPlay"] = True
                    o["retailPricePhp"] = 0.0
            elif len(owns) == 1 and retail_val is not None and owns[0].get("retailPricePhp") is None:
                owns[0]["retailPricePhp"] = retail_val
            ts = now_iso()
            ry = str(body.get("releaseYear") or "").strip()
            new_game = {
                "id": str(uuid.uuid4()),
                "title": title,
                "status": str(body.get("status") or "Not Played"),
                "coverUrl": str(body.get("coverUrl") or "").strip(),
                "developer": str(body.get("developer") or "").strip(),
                "publisher": str(body.get("publisher") or "").strip(),
                "releaseYear": int(ry) if ry.isdigit() else None,
                "retailPricePhp": retail_val,
                "dlcSpendPhp": safe_float(body.get("dlcSpendPhp")) or 0.0,
                "isFreeToPlay": is_f2p,
                "priceSource": str(body.get("priceSource") or "manual"),
                "priceManual": retail_val is not None,
                "notes": str(body.get("notes") or "").strip(),
                "ownerships": owns,
                "createdAt": ts,
                "updatedAt": ts,
            }
            games = load_library()
            games.append(new_game)
            save_library(games)
            wm = load_prefs()["worthMode"]
            mtime = LIBRARY_PATH.stat().st_mtime if LIBRARY_PATH.is_file() else 0.0
            self.send_json(200, {
                "ok": True,
                "game": {**new_game, "_val": compute_game_valuation(new_game, wm)},
                "stats": compute_stats(games, wm),
                "libraryMtime": mtime,
            })
            return

        if path == "/api/import":
            incoming = body.get("games")
            if not isinstance(incoming, list):
                self.send_json(400, {"error": "Invalid backup JSON (missing games array)."})
                return
            mode = body.get("mode") or "merge"
            if mode == "replace":
                save_library(incoming)
                self.send_json(200, {"ok": True, "count": len(incoming)})
            else:
                games = load_library()
                existing_ids = {g.get("id") for g in games}
                added = 0
                for item in incoming:
                    if isinstance(item, dict) and item.get("title"):
                        if item.get("id") not in existing_ids:
                            games.append(item)
                            added += 1
                save_library(games)
                self.send_json(200, {"ok": True, "added": added, "total": len(games)})
            return

        self.send_json(404, {"error": "Not found"})

    def do_PUT(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        if not path.startswith("/api/games/"):
            self.send_json(404, {"error": "Not found"})
            return
        gid = urllib.parse.unquote(path[len("/api/games/"):]).strip()
        body = self.read_json_body()
        games = load_library()
        target = next((g for g in games if g.get("id") == gid), None)
        if not target:
            self.send_json(404, {"error": "Game not found."})
            return

        for f in ("title", "status", "coverUrl", "developer", "publisher", "notes", "priceSource"):
            if f in body:
                target[f] = str(body[f] or "").strip()
        if "releaseYear" in body:
            ry = str(body.get("releaseYear") or "").strip()
            target["releaseYear"] = int(ry) if ry.isdigit() else None
        if "retailPricePhp" in body:
            rv = safe_float(body.get("retailPricePhp"))
            target["retailPricePhp"] = rv
            target["priceManual"] = rv is not None
        if "dlcSpendPhp" in body:
            target["dlcSpendPhp"] = safe_float(body.get("dlcSpendPhp")) or 0.0
        if "isFreeToPlay" in body:
            target["isFreeToPlay"] = bool(body.get("isFreeToPlay"))
        if "ownerships" in body:
            owns = sanitize_ownerships(body.get("ownerships"))
            if owns:
                target["ownerships"] = owns
        if target.get("isFreeToPlay"):
            target["retailPricePhp"] = 0.0
            for o in target.get("ownerships") or []:
                o["isFreeToPlay"] = True
                o["retailPricePhp"] = 0.0
        elif "retailPricePhp" in body and len(target.get("ownerships") or []) == 1:
            target["ownerships"][0]["retailPricePhp"] = target.get("retailPricePhp")
            target["ownerships"][0]["isFreeToPlay"] = False
        if "dlcSpendPhp" in body and len(target.get("ownerships") or []) == 1:
            target["ownerships"][0]["dlcSpendPhp"] = target.get("dlcSpendPhp") or 0.0

        target["updatedAt"] = now_iso()
        save_library(games)
        wm = load_prefs()["worthMode"]
        mtime = LIBRARY_PATH.stat().st_mtime if LIBRARY_PATH.is_file() else 0.0
        self.send_json(200, {
            "ok": True,
            "game": {**target, "_val": compute_game_valuation(target, wm)},
            "stats": compute_stats(games, wm),
            "libraryMtime": mtime,
        })

    def do_DELETE(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        if not path.startswith("/api/games/"):
            self.send_json(404, {"error": "Not found"})
            return
        gid = urllib.parse.unquote(path[len("/api/games/"):]).strip()
        games = load_library()
        new_games = [g for g in games if g.get("id") != gid]
        if len(new_games) == len(games):
            self.send_json(404, {"error": "Game not found."})
            return
        save_library(new_games)
        wm = load_prefs()["worthMode"]
        mtime = LIBRARY_PATH.stat().st_mtime if LIBRARY_PATH.is_file() else 0.0
        self.send_json(200, {
            "ok": True,
            "stats": compute_stats(new_games, wm),
            "libraryMtime": mtime,
        })


def _shutdown_server() -> None:
    time.sleep(0.08)
    if SERVER_REF:
        try:
            SERVER_REF.shutdown()
        except Exception:
            pass
    os._exit(0)


def _watch_parent_stdin() -> None:
    try:
        fd = sys.stdin.fileno()
        while True:
            chunk = os.read(fd, 1)
            if not chunk:
                break
    except Exception:
        pass
    os._exit(0)


def main() -> None:
    global SERVER_REF
    embedded = "--embedded" in sys.argv
    port = 0 if embedded else 8768
    for i, a in enumerate(sys.argv):
        if a == "--port" and i + 1 < len(sys.argv):
            port = int(sys.argv[i + 1])

    server = ThreadingHTTPServer(("127.0.0.1", port), VaultHandler)
    server.daemon_threads = True
    server.allow_reuse_address = True
    SERVER_REF = server
    actual_port = server.server_address[1]

    if embedded:
        threading.Thread(target=_watch_parent_stdin, daemon=True).start()
        print(f"READY {actual_port}", flush=True)
    else:
        print(f"Games Vault listening at http://127.0.0.1:{actual_port}/", flush=True)

    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
