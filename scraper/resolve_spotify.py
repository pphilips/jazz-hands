"""Find each record's album on Spotify, so Play on Spotify opens the album
itself instead of a prefilled search.

Runs in the Pages build when the repository has the SPOTIFY_CLIENT_ID and
SPOTIFY_CLIENT_SECRET secrets (a Spotify developer app, client credentials:
no user sign-in). Without them it does nothing and the site keeps its search
links.

Which records: every record in data/albums.json and the seed lists first, then
the rest of the catalogue from the title index (data/dump/t/), most-pressed
first. Each deploy looks up as many as fit in the time cap and remembers the
answers (hits and misses) in CACHE_JSON, which the workflow keeps between runs
with actions/cache, so coverage grows with every deploy.

Matching is strict: the Spotify album's title must match the record's title
(the same folding the cover lookup uses) and one of its artists must share a
word with the leader. A record with no confident match keeps the search link.

Output: data/sp/index.json ({"buckets": N}) and data/sp/<rid % N>.json
({rid: spotify album id}). The pages fetch one small bucket per record shown.

Usage: python resolve_spotify.py SITE_DATA_DIR [DUMP_DIR] [CACHE_JSON]
"""
from __future__ import annotations

import base64
import json
import os
import re
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from resolve_covers import dz_fold, same_artist  # noqa: E402

UA = "jazz-hands/1.0 (+https://github.com/pphilips/jazz-hands)"
API = "https://api.spotify.com/v1"
BUCKETS = 256
BUDGET = float(os.environ.get("SPOTIFY_BUDGET", 10 * 60))  # seconds per deploy
PACE = 0.25  # seconds between requests; Spotify's dev-mode quota is per app
RETRY_DAYS = 30  # look again for records that had no match this long ago
START = time.monotonic()


def over_budget() -> bool:
    return time.monotonic() - START > BUDGET


class Spotify:
    def __init__(self, cid: str, secret: str) -> None:
        self.cid, self.secret = cid, secret
        self.s = requests.Session()
        self.s.headers["User-Agent"] = UA
        self.token, self.expires = "", 0.0
        self.quota_hit = False

    def _auth(self) -> None:
        basic = base64.b64encode(f"{self.cid}:{self.secret}".encode()).decode()
        r = self.s.post("https://accounts.spotify.com/api/token", data={"grant_type": "client_credentials"},
                        headers={"Authorization": f"Basic {basic}"}, timeout=20)
        r.raise_for_status()
        d = r.json()
        self.token, self.expires = d["access_token"], time.monotonic() + d.get("expires_in", 3600) - 120

    def search_albums(self, q: str) -> list[dict] | None:
        """Album hits, or None when Spotify couldn't be asked."""
        for attempt in range(4):
            if time.monotonic() > self.expires:
                self._auth()
            time.sleep(PACE)
            try:
                r = self.s.get(f"{API}/search", params={"q": q, "type": "album", "limit": 10, "market": "US"},
                               headers={"Authorization": f"Bearer {self.token}"}, timeout=20)
            except requests.RequestException:
                continue
            if r.status_code == 401:
                self.expires = 0
                continue
            if r.status_code == 429:
                try:
                    if (r.json() or {}).get("reason") == "QUOTA_EXCEEDED":
                        self.quota_hit = True
                        return None
                except ValueError:
                    pass
                wait = min(int(r.headers.get("Retry-After", "5") or 5), 60)
                if wait > 30:  # a long cool-down: stop for this deploy
                    self.quota_hit = True
                    return None
                time.sleep(wait)
                continue
            if r.status_code >= 500:
                time.sleep(2 * (attempt + 1))
                continue
            if not r.ok:
                return None
            return ((r.json() or {}).get("albums") or {}).get("items") or []
        return None


def bare(title: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", title)).strip()


def lead_of(artist: str) -> str:
    return re.split(r",|&| and | with ", artist)[0].strip()


def same_title(found: str, title: str) -> bool:
    """Stricter than the cover check: a wrong album is worse than a search.
    Equal after folding (which drops remaster/deluxe/edition and anything in
    brackets), or equal before a subtitle, or Spotify's title is the record's
    title (two words or more) plus a subtitle."""
    a, b = dz_fold(found), dz_fold(title)
    if not a or not b:
        return False
    if a == b:
        return True
    head = lambda s: dz_fold(s.split(":")[0].split(" - ")[0])  # noqa: E731
    if head(found) and head(found) == head(title) and len(head(title).split()) >= 2:
        return True
    return len(b.split()) >= 2 and a.startswith(b + " ")


def pick(items: list[dict], artist: str, title: str) -> str:
    """The best matching album id, or ""."""
    hits = []
    for i, it in enumerate(items):
        if not it or not it.get("id"):
            continue
        names = " ".join(a.get("name", "") for a in it.get("artists") or [])
        if same_title(it.get("name", ""), title) and same_artist(artist, names):
            # Prefer proper albums over compilations, then Spotify's own order.
            hits.append((it.get("album_type") == "compilation", i, it["id"]))
    return min(hits)[2] if hits else ""


def find(sp: Spotify, artist: str, title: str) -> str | None:
    t, lead = bare(title), lead_of(artist)
    if not t or not lead or lead.lower() in ("various", "various artists"):
        return ""
    q = f"{t} artist:{lead}".replace('"', "")
    items = sp.search_albums(q)
    if items is None:
        return None
    return pick(items, artist, title)


def candidates(data: Path, dump: Path | None) -> list[tuple[int, str, str]]:
    """(rid, artist, title): curated records first, then the catalogue by pressings."""
    out: list[tuple[int, str, str]] = []
    seen: set[int] = set()

    def add(rid, artist, title):
        if rid and rid not in seen and artist and title:
            seen.add(rid)
            out.append((int(rid), artist, title))

    try:
        for a in json.loads((data / "albums.json").read_text())["albums"]:
            add(a.get("cover_rid"), a.get("artist", ""), a.get("title", ""))
    except (OSError, ValueError, KeyError):
        pass
    for p in sorted((data / "seeds").glob("*.json")):
        if p.name == "index.json":
            continue
        try:
            for a in json.loads(p.read_text())["albums"]:
                add(a[0], a[2], a[3])
        except (OSError, ValueError, KeyError, IndexError):
            continue
    rest = []
    if dump and (dump / "t").is_dir():
        for f in (dump / "t").glob("*.json"):
            try:
                for e in json.loads(f.read_text()):  # [rid, pid, title, leaders, year, pop]
                    rest.append((e[5] or 0, e[0], e[3], e[2]))
            except (OSError, ValueError, IndexError):
                continue
    rest.sort(key=lambda e: (-e[0], e[1]))
    for _, rid, artist, title in rest:
        add(rid, artist, title)
    return out


def write_buckets(data: Path, found: dict[int, str]) -> None:
    d = data / "sp"
    d.mkdir(parents=True, exist_ok=True)
    buckets: list[dict[str, str]] = [{} for _ in range(BUCKETS)]
    for rid, sid in found.items():
        buckets[rid % BUCKETS][str(rid)] = sid
    for i, b in enumerate(buckets):
        (d / f"{i}.json").write_text(json.dumps(b, separators=(",", ":")))
    (d / "index.json").write_text(json.dumps({"buckets": BUCKETS, "albums": len(found)}))


def main() -> None:
    data = Path(sys.argv[1])
    dump = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    cache_p = Path(sys.argv[3]) if len(sys.argv) > 3 else None
    cache: dict[str, list] = {}
    if cache_p and cache_p.exists():
        try:
            cache = json.loads(cache_p.read_text()).get("albums", {})
        except ValueError:
            cache = {}

    cid, secret = os.environ.get("SPOTIFY_CLIENT_ID", ""), os.environ.get("SPOTIFY_CLIENT_SECRET", "")
    today = time.strftime("%Y-%m-%d")
    stale = time.strftime("%Y-%m-%d", time.gmtime(time.time() - RETRY_DAYS * 86400))
    asked = hits = 0
    if cid and secret:
        sp = Spotify(cid, secret)
        try:
            for rid, artist, title in candidates(data, dump):
                if over_budget() or sp.quota_hit:
                    break
                c = cache.get(str(rid))
                if c and (c[0] or c[1] >= stale):
                    continue
                sid = find(sp, artist, title)
                if sid is None:  # couldn't ask: try again next deploy
                    continue
                asked += 1
                hits += bool(sid)
                cache[str(rid)] = [sid, today]
        except Exception as e:  # noqa: BLE001 - never break the deploy over links
            print(f"resolve_spotify: stopped early ({e})", file=sys.stderr)
    else:
        print("resolve_spotify: no SPOTIFY_CLIENT_ID/SECRET; using cached links only")

    if cache_p:
        cache_p.parent.mkdir(parents=True, exist_ok=True)
        cache_p.write_text(json.dumps({"v": 1, "albums": cache}, separators=(",", ":")))
    found = {int(rid): v[0] for rid, v in cache.items() if v and v[0]}
    if found:
        write_buckets(data, found)
    print(f"resolve_spotify: {len(found)} records link straight to Spotify; asked about {asked} this run, {hits} found "
          f"({time.monotonic() - START:.0f}s{', stopped at the time cap' if over_budget() else ''})")


if __name__ == "__main__":
    main()
