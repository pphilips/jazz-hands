"""Point the site's covers at hosted cover images instead of rehosting them.

Deezer's image CDN first (fast for visitors; Deezer's API is non-commercial
only, so set COVERS_DEEZER=0 if the site ever carries ads or affiliate links),
then the Cover Art Archive (MusicBrainz's free cover database).

Runs in the Pages build. For every record in data/albums.json (via cover_rid)
and data/seeds/*.json (via rid), asks MusicBrainz which release or release
group links to that Discogs release (or its master), checks that the Cover Art
Archive has a front image for it, and writes the CAA link into the cover field.
Records it can't place keep an empty cover; the page then looks them up itself.

Never fails the build: if MusicBrainz is down, the site ships without
prefilled covers.

Usage: python resolve_covers.py SITE_DATA_DIR [DUMP_DIR] [CACHE_JSON]
  SITE_DATA_DIR  the data/ folder to rewrite in place (albums.json, seeds/)
  DUMP_DIR       optional data/dump/ with player shards, to find master ids
  CACHE_JSON     optional: covers found by earlier builds (kept by the Pages
                 workflow with actions/cache). Hits are reused as they are;
                 misses are retried after RETRY_DAYS. Only new records are
                 looked up, so a deploy takes seconds once the cache is warm.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import unicodedata
from pathlib import Path

from concurrent.futures import ThreadPoolExecutor, as_completed

import requests

UA = "jazz-hands/1.0 (+https://github.com/pphilips/jazz-hands)"
MB = "https://musicbrainz.org/ws/2/url"
CAA = "https://coverartarchive.org"
BATCH = 40  # resources per MusicBrainz request
RETRY_DAYS = 14  # look again for records that had no cover this long ago
BUDGET = 12 * 60  # seconds, checks included: past this, ship what's found so a slow MusicBrainz can't hold up a deploy
START = time.monotonic()


def over_budget() -> bool:
    return time.monotonic() - START > BUDGET


def masters_from_shards(dump: Path | None, rids: set[int]) -> dict[int, int]:
    """rid -> Discogs master id, read from the player shards."""
    out: dict[int, int] = {}
    if not dump or not (dump / "p").is_dir():
        return out
    want = {str(r) for r in rids}
    for f in (dump / "p").glob("*.json"):
        try:
            recs = json.loads(f.read_text()).get("records", {})
        except (OSError, ValueError):
            continue
        for rid in want.intersection(recs):
            rec = recs[rid]
            if len(rec) > 5 and rec[5]:
                out[int(rid)] = int(rec[5])
        if len(out) == len(want):
            break
    return out


def parse_url_lookup(data: dict) -> dict[str, list[str]]:
    """MusicBrainz url lookup -> {discogs url: [CAA candidate urls, best first]}."""
    found: dict[str, list[str]] = {}
    urls = data.get("urls") or ([data] if data.get("resource") else [])
    for u in urls:
        cands = []
        for rel in u.get("relations") or []:
            rg = rel.get("release_group") or rel.get("release-group")
            if rg and rg.get("id"):
                cands.append(f"{CAA}/release-group/{rg['id']}/front-250")
            r = rel.get("release")
            if r and r.get("id"):
                cands.append(f"{CAA}/release/{r['id']}/front-250")
        if cands:
            found[u["resource"]] = sorted(set(cands), key=lambda c: ("/release-group/" not in c, cands.index(c)))
    return found


def lookup(session: requests.Session, resources: list[str]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for i in range(0, len(resources), BATCH):
        if over_budget():
            break
        chunk = resources[i:i + BATCH]
        params = [("resource", r) for r in chunk] + [("inc", "release-rels release-group-rels"), ("fmt", "json")]
        for attempt in range(4):
            time.sleep(1.1)
            try:
                r = session.get(MB, params=params, timeout=30)
            except requests.RequestException:
                continue
            if r.status_code in (429, 503):
                time.sleep(5 * (attempt + 1))
                continue
            if r.status_code == 404:  # none of this batch is linked
                break
            if r.ok:
                found.update(parse_url_lookup(r.json()))
            break
    return found


def fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", s)
    s = re.sub(r"\b(the|and|a|vol|volume)\b", " ", s.replace("&", " and "))
    return " ".join(re.sub(r"[^a-z0-9]+", " ", s).split())


def search_release_groups(session: requests.Session, artist: str, title: str) -> list[str]:
    """Fallback: release groups whose title matches exactly (folded) and whose
    artist credit shares the leader's surname. Strict, to avoid wrong covers."""
    t = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", title).strip()
    a = re.split(r",|&| and | with ", artist)[0].strip()
    if not t or not a:
        return []
    q = f'releasegroup:"{t.replace(chr(34), "")}" AND artist:"{a.replace(chr(34), "")}"'.replace("\\", "")
    for attempt in range(3):
        time.sleep(1.1)
        try:
            r = session.get("https://musicbrainz.org/ws/2/release-group", params={"query": q, "fmt": "json", "limit": 5}, timeout=30)
        except requests.RequestException:
            continue
        if r.status_code in (429, 503):
            time.sleep(5 * (attempt + 1))
            continue
        if not r.ok:
            return []
        surname = fold(a).split()[-1:] or [""]
        out = []
        for rg in r.json().get("release-groups", []):
            credit = fold(" ".join(c.get("name", "") + " " + c.get("artist", {}).get("name", "") for c in rg.get("artist-credit", [])))
            if rg.get("score", 0) >= 90 and fold(rg.get("title", "")) == fold(t) and surname[0] in credit.split():
                out.append(f"{CAA}/release-group/{rg['id']}/front-250")
        return out
    return []


DZ_STOP = re.compile(r"\b(the|and|a|remaster(ed)?|deluxe|edition|expanded|version|mono|stereo)\b")


def dz_fold(s: str) -> str:
    """Same folding as the page's own Deezer check (assets/album.js)."""
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    s = DZ_STOP.sub(" ", re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", s))
    return " ".join(re.sub(r"[^a-z0-9]+", " ", s).split())


def same_title(a: str, b: str) -> bool:
    a, b = dz_fold(a), dz_fold(b)
    if not a or not b:
        return False
    if a == b or a in b or b in a:
        return True
    x, y = set(a.split()), set(b.split())
    return len(x & y) / len(x | y) >= 0.6


def same_artist(artist: str, other: str) -> bool:
    o = set(dz_fold(other).split())
    return any(len(w) > 2 and w in o for w in dz_fold(artist).split())


def deezer_cover(session: requests.Session, artist: str, title: str) -> str | None:
    """Deezer album cover (250px) when title and artist both match, "" when
    Deezer answered with no match, None when it couldn't be asked."""
    lead = re.split(r",|&| and | with ", artist)[0].strip()
    bare = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", title)
    q = f"{lead} {bare}".strip()
    for attempt in range(3):
        time.sleep(0.12)  # Deezer allows 50 requests per 5 seconds
        try:
            r = session.get("https://api.deezer.com/search/album", params={"q": q, "limit": 8}, timeout=15)
            data = r.json()
        except (requests.RequestException, ValueError):
            continue
        if "error" in data:  # quota: {"error": {"code": 4, ...}}
            time.sleep(5 * (attempt + 1))
            continue
        for h in data.get("data", []):
            if same_title(h.get("title", ""), title) and same_artist(artist, (h.get("artist") or {}).get("name", "")) and h.get("cover_medium"):
                return h["cover_medium"]
        return ""
    return None


def has_art(session: requests.Session, url: str) -> str:
    """The image's link if the Cover Art Archive has it, else "". Returns the
    Internet Archive address CAA redirects to, which saves visitors a hop."""
    try:
        r = session.head(url, allow_redirects=True, timeout=10)
    except requests.RequestException:
        return ""
    if r.status_code != 200:
        return ""
    for h in r.history:
        loc = h.headers.get("Location", "")
        if loc.startswith("https://archive.org/download/"):
            return loc
    return url


def main() -> None:
    data = Path(sys.argv[1])
    dump = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    albums_p = data / "albums.json"
    albums = json.loads(albums_p.read_text())
    seeds = {p: json.loads(p.read_text()) for p in sorted((data / "seeds").glob("*.json")) if p.name != "index.json"}

    rids = {a["cover_rid"] for a in albums["albums"] if a.get("cover_rid")}
    names: dict[int, tuple[str, str]] = {a["cover_rid"]: (a["artist"], a["title"]) for a in albums["albums"] if a.get("cover_rid")}
    for sd in seeds.values():
        rids.update(a[0] for a in sd["albums"])
        for a in sd["albums"]:
            names.setdefault(a[0], (a[2], a[3]))
    cache_p = Path(sys.argv[3]) if len(sys.argv) > 3 else None
    cache: dict[str, list] = {}
    if cache_p and cache_p.exists():
        try:
            cache = json.loads(cache_p.read_text()).get("covers", {})
        except ValueError:
            cache = {}
    today = time.strftime("%Y-%m-%d")
    stale = time.strftime("%Y-%m-%d", time.gmtime(time.time() - RETRY_DAYS * 86400))
    cover: dict[int, str] = {}
    for rid in rids:
        url, day = (cache.get(str(rid)) or ["", ""])[:2]
        if url:
            cover[rid] = url
    known = {rid for rid in rids if str(rid) in cache and (cache[str(rid)][0] or cache[str(rid)][1] >= stale)}
    every = rids
    rids = rids - known  # only these are looked up this time
    # Deezer first: its CDN is fast for visitors.
    session = requests.Session()
    session.headers["User-Agent"] = UA
    dz_asked = 0
    if os.environ.get("COVERS_DEEZER", "1") != "0":
        for rid in sorted(rids):
            if over_budget() or rid not in names:
                continue
            url = deezer_cover(session, *names[rid])
            dz_asked += url is not None
            if url:
                cover[rid] = url
    dz_hits = len(cover.keys() & rids)
    rids_all = rids
    rids = rids - cover.keys()  # the Cover Art Archive looks for the rest
    masters = masters_from_shards(dump, rids)

    def resources(rid: int) -> list[str]:
        res = [f"https://www.discogs.com/release/{rid}"]
        if masters.get(rid):
            res.insert(0, f"https://www.discogs.com/master/{masters[rid]}")
        return res

    all_res = sorted({r for rid in rids for r in resources(rid)})
    try:
        found = lookup(session, all_res)
    except Exception as e:  # noqa: BLE001 - never break the deploy over covers
        print(f"resolve_covers: MusicBrainz lookup failed ({e}); shipping without covers", file=sys.stderr)
        found = {}

    checked: dict[str, str] = {}

    def check_all(cands_by_rid: dict[int, list[str]]) -> None:
        """HEAD-check candidates a few at a time (CAA redirects to the Internet
        Archive, which is slow per request but fine with light concurrency)."""
        todo = sorted({c for cs in cands_by_rid.values() for c in cs} - checked.keys())
        if not todo and not cands_by_rid:
            return
        pool = ThreadPoolExecutor(max_workers=8)
        futs = {pool.submit(has_art, session, c): c for c in todo}
        for f in as_completed(futs):
            if not f.cancelled():
                checked[futs[f]] = f.result()
            if over_budget():  # ship what's checked; the rest waits for the next deploy
                pool.shutdown(wait=True, cancel_futures=True)
                break
        pool.shutdown(wait=True)
        for rid, cs in cands_by_rid.items():
            hit = next((checked[c] for c in cs if checked.get(c)), None)
            if hit:
                cover[rid] = hit

    linked = {rid: [c for res in resources(rid) for c in found.get(res, [])] for rid in rids}
    check_all({rid: cs for rid, cs in linked.items() if cs})

    # Records MusicBrainz doesn't link to Discogs (or whose link has no art):
    # a strict title + artist search, one request a second.
    searched = 0
    by_search: dict[int, list[str]] = {}
    for rid in sorted(rids - cover.keys()):
        if over_budget():
            break
        if rid not in names:
            continue
        searched += 1
        try:
            by_search[rid] = search_release_groups(session, *names[rid])
        except Exception:  # noqa: BLE001
            pass
    check_all({rid: cs for rid, cs in by_search.items() if cs})

    # Remember this run's answers, misses included, so the next deploy skips them.
    # A record the time cap cut off stays unknown and is tried next time.
    rids = rids_all
    fully_checked = lambda rid: all(c in checked for c in linked.get(rid, []) + by_search.get(rid, []))  # noqa: E731
    done = set(cover) | {rid for rid in rids if (rid in by_search or rid not in names) and fully_checked(rid)}
    if dz_asked == 0 and os.environ.get("COVERS_DEEZER", "1") != "0":
        done &= set(cover)  # Deezer was unreachable: don't cache misses
    if not found and rids:
        done &= set(cover)  # MusicBrainz was unreachable: don't cache misses
    for rid in done:
        cache[str(rid)] = [cover.get(rid, ""), today]
    if cache_p:
        cache_p.parent.mkdir(parents=True, exist_ok=True)
        cache_p.write_text(json.dumps({"v": 1, "covers": cache}, separators=(",", ":")))

    for a in albums["albums"]:
        a["cover"] = cover.get(a.get("cover_rid")) or None
    albums_p.write_text(json.dumps(albums, ensure_ascii=False, indent=1))
    for p, sd in seeds.items():
        for a in sd["albums"]:
            c = cover.get(a[0], "")
            if len(a) > 5:
                a[5] = c
            elif c:  # lists written without a cover field
                a.extend([""] * (5 - len(a)) + [c])
        p.write_text(json.dumps(sd, ensure_ascii=False, separators=(",", ":")))
    print(f"resolve_covers: {len(cover)} of {len(every)} records have covers; looked up {len(rids)} not in the cache, {dz_hits} from Deezer "
          f"({len(found)} MusicBrainz links, {len(masters)} masters known, {searched} searched by title, {time.monotonic() - START:.0f}s{', stopped at the time cap' if over_budget() else ''})")


if __name__ == "__main__":
    main()
