"""Point the site's covers at the Cover Art Archive instead of rehosting images.

Runs in the Pages build. For every record in data/albums.json (via cover_rid)
and data/seeds/*.json (via rid), asks MusicBrainz which release or release
group links to that Discogs release (or its master), checks that the Cover Art
Archive has a front image for it, and writes the CAA link into the cover field.
Records it can't place keep an empty cover; the page then looks them up itself.

Never fails the build: if MusicBrainz is down, the site ships without
prefilled covers.

Usage: python resolve_covers.py SITE_DATA_DIR [DUMP_DIR]
  SITE_DATA_DIR  the data/ folder to rewrite in place (albums.json, seeds/)
  DUMP_DIR       optional data/dump/ with player shards, to find master ids
"""
from __future__ import annotations

import json
import re
import sys
import time
import unicodedata
from pathlib import Path

import requests

UA = "jazz-hands/1.0 (+https://github.com/pphilips/jazz-hands)"
MB = "https://musicbrainz.org/ws/2/url"
CAA = "https://coverartarchive.org"
BATCH = 40  # resources per MusicBrainz request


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


def has_art(session: requests.Session, url: str) -> bool:
    try:
        r = session.head(url, allow_redirects=True, timeout=30)
        return r.status_code == 200
    except requests.RequestException:
        return False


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
    masters = masters_from_shards(dump, rids)

    def resources(rid: int) -> list[str]:
        res = [f"https://www.discogs.com/release/{rid}"]
        if masters.get(rid):
            res.insert(0, f"https://www.discogs.com/master/{masters[rid]}")
        return res

    session = requests.Session()
    session.headers["User-Agent"] = UA
    all_res = sorted({r for rid in rids for r in resources(rid)})
    try:
        found = lookup(session, all_res)
    except Exception as e:  # noqa: BLE001 - never break the deploy over covers
        print(f"resolve_covers: MusicBrainz lookup failed ({e}); shipping without covers", file=sys.stderr)
        found = {}

    cover: dict[int, str] = {}
    checked: dict[str, bool] = {}
    for rid in sorted(rids):
        for res in resources(rid):
            for c in found.get(res, []):
                if c not in checked:
                    checked[c] = has_art(session, c)
                    time.sleep(0.2)
                if checked[c]:
                    cover[rid] = c
                    break
            if rid in cover:
                break

    # Records MusicBrainz doesn't link to Discogs: a strict title + artist search.
    searched = 0
    for rid in sorted(rids - cover.keys()):
        if rid not in names:
            continue
        searched += 1
        try:
            cands = search_release_groups(session, *names[rid])
        except Exception:  # noqa: BLE001
            cands = []
        for c in cands:
            if c not in checked:
                checked[c] = has_art(session, c)
                time.sleep(0.2)
            if checked[c]:
                cover[rid] = c
                break

    for a in albums["albums"]:
        a["cover"] = cover.get(a.get("cover_rid")) or None
    albums_p.write_text(json.dumps(albums, ensure_ascii=False, indent=1))
    for p, sd in seeds.items():
        for a in sd["albums"]:
            a[5] = cover.get(a[0], "")
        p.write_text(json.dumps(sd, ensure_ascii=False, separators=(",", ":")))
    print(f"resolve_covers: {len(cover)} of {len(rids)} records have Cover Art Archive covers "
          f"({len(found)} MusicBrainz links, {len(masters)} masters known, {searched} searched by title)")


if __name__ == "__main__":
    main()
