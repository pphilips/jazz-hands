"""Build data/albums.json, data/musicians.json and data/failures.json.

    python scraper/build.py            # uses .cache/ for HTTP responses
    python scraper/build.py --no-cache

Stages:
  1. Scrape the 100 albums from the New Yorker article.
  2. Find each album's Wikipedia page and parse its Personnel section.
  3. Merge name variants into one musician each, and write the JSON files.

Nothing is dropped silently: every album that has no page, no personnel
section, or an empty one is listed in data/failures.json with the reason
and what was tried.
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))

import newyorker  # noqa: E402
from normalize import clean_display_name, instrument_family, is_playing_credit, looks_like_person, name_key, slug  # noqa: E402

# Discogs release whose artwork stands for each New Yorker pick (rank -> release id).
NY_COVER_RIDS = json.loads((Path(__file__).resolve().parent / "ny_cover_releases.json").read_text())
from discogs import Discogs, DiscogsUnavailable, find_release  # noqa: E402
from wikipedia import USER_AGENT, CacheMiss, Wiki, find_album_page, parse_personnel  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OVERRIDES = Path(__file__).parent / "overrides.json"


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def fetch_list(cache: Path | None) -> str:
    cached = cache / "newyorker.html" if cache else None
    if cached and cached.exists():
        return cached.read_text()
    resp = requests.get(newyorker.URL, headers={"User-Agent": USER_AGENT}, timeout=30)
    resp.raise_for_status()
    if cached:
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_text(resp.text)
    return resp.text


def load_overrides() -> dict:
    if OVERRIDES.exists():
        raw = json.loads(OVERRIDES.read_text())
        return {k: v for k, v in raw.items() if not k.startswith("_")}
    return {}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-cache", action="store_true")
    ap.add_argument("--wiki-cache-only", action="store_true",
                    help="use only cached Wikipedia responses; albums never fetched go to Discogs")
    ap.add_argument("--discogs-dir", type=Path,
                    help="read Discogs personnel from per-album files ({rank:03d}.json) instead of the API")
    ap.add_argument("--no-discogs", action="store_true", help="skip the Discogs fallback")
    ap.add_argument("--discogs-only", action="store_true",
                    help="reuse data/albums.json and only run the Discogs fallback on albums without personnel")
    ap.add_argument("--limit", type=int, help="only process the first N albums (debugging)")
    args = ap.parse_args()
    cache = None if args.no_cache else ROOT / ".cache"

    failures: list[dict] = []

    if args.discogs_only:
        albums, failures = load_previous()
        wiki = Wiki(cache / "wikipedia" if cache else None)
        discogs_fallback(albums, cache, failures, args.discogs_dir)
        add_missing_leaders(albums, failures)
        return write_outputs(albums, build_musicians(albums, wiki, failures), failures)

    # 1. The list -----------------------------------------------------------
    albums, list_failures = newyorker.parse_list(fetch_list(cache))
    failures.extend(list_failures)
    log(f"New Yorker: {len(albums)} albums parsed, {len(list_failures)} unparsed entries")
    if len(albums) != 100:
        failures.append({"stage": "newyorker", "reason": f"expected 100 albums, parsed {len(albums)}"})
    if args.limit:
        albums = albums[: args.limit]

    # 2. Wikipedia ----------------------------------------------------------
    wiki = Wiki(cache / "wikipedia" if cache else None, cache_only=args.wiki_cache_only)
    overrides = load_overrides()
    for album in albums:
        album["id"] = f"{album['rank']:03d}-{slug(album['title'])[:40]}"
        leader_names = newyorker.leaders(album["artist"])
        album["leaders"] = leader_names
        album["personnel"] = []
        album["wikipedia"] = []
        label = f"#{album['rank']} {album['artist']} – {album['title']}"

        override = overrides.get(str(album["rank"]), "auto")
        if override is None:
            album["status"] = "skipped (override)"
            failures.append({"stage": "wikipedia", "rank": album["rank"], "album": label,
                             "reason": "Wikipedia skipped by overrides.json"})
            continue
        try:
            if override != "auto":
                titles = override if isinstance(override, list) else [override]
                pages = [p for p in (wiki.parse(t) for t in titles) if p]
                for p in pages:
                    p["match"] = {"how": "override"}
                attempts = [f"override {t}" for t in titles]
            else:
                pages, attempts = find_album_page(wiki, album, leader_names)
        except CacheMiss:
            album["status"] = "wikipedia not fetched"
            failures.append({"stage": "wikipedia", "rank": album["rank"], "album": label,
                             "reason": "not looked up: the Wikipedia run was stopped early because of rate limits"})
            continue
        except requests.RequestException as exc:
            album["status"] = "error"
            failures.append({"stage": "wikipedia", "rank": album["rank"], "album": label,
                             "reason": "request failed", "detail": str(exc)})
            log(f"  ERROR {label}: {exc}")
            continue

        if not pages:
            album["status"] = "no wikipedia page"
            failures.append({"stage": "wikipedia", "rank": album["rank"], "album": label,
                             "reason": "no matching Wikipedia page", "tried": attempts})
            log(f"  miss  {label}")
            continue

        statuses = []
        for page in pages:
            credits, status = parse_personnel(page["text"])
            statuses.append(status)
            album["wikipedia"].append({
                "title": page["title"],
                "url": "https://en.wikipedia.org/wiki/" + page["title"].replace(" ", "_"),
                "match": page.get("match"),
                "personnel_status": status,
            })
            for c in credits:
                c["source_page"] = page["title"]
            album["personnel"].extend(credits)
        album["status"] = "ok" if "ok" in statuses else statuses[0]
        if album["status"] == "ok":
            album["source"] = "wikipedia"
        if album["status"] != "ok":
            failures.append({"stage": "personnel", "rank": album["rank"], "album": label,
                             "reason": album["status"],
                             "pages": [w["title"] for w in album["wikipedia"]]})
        match = pages[0].get("match", {})
        if match.get("how") == "search" or match.get("similarity", 1) < 0.85:
            failures.append({"stage": "review", "rank": album["rank"], "album": label,
                             "reason": "matched by search or fuzzy title; check it",
                             "pages": [w["title"] for w in album["wikipedia"]]})
        log(f"  {album['status']:<24} {label} -> {', '.join(w['title'] for w in album['wikipedia'])}"
            f" ({len(album['personnel'])} musicians)")

    # 2b. Discogs fallback -----------------------------------------------------
    if not args.no_discogs:
        discogs_fallback(albums, cache, failures, args.discogs_dir)

    add_missing_leaders(albums, failures)

    # 3. Musicians ----------------------------------------------------------
    musicians = build_musicians(albums, wiki, failures)

    return write_outputs(albums, musicians, failures)


def load_previous() -> tuple[list[dict], list[dict]]:
    """Reload a finished run so the Discogs pass can be redone on its own."""
    albums = json.loads((DATA / "albums.json").read_text())["albums"]
    failures = json.loads((DATA / "failures.json").read_text())["failures"]
    # Drop the old name-level and Discogs entries; they are recomputed.
    failures = [f for f in failures if f.get("stage") not in ("names", "discogs")
                and "Discogs" not in f.get("reason", "")]
    for a in albums:
        a["leaders"] = newyorker.leaders(a["artist"])
        for c in a["personnel"]:
            c.setdefault("wiki", None)
    return albums, failures


def write_outputs(albums: list[dict], musicians: list[dict], failures: list[dict]) -> int:
    DATA.mkdir(exist_ok=True)
    out_albums = []
    for a in albums:
        out_albums.append({
            "id": a["id"],
            "rank": a["rank"],
            "artist": a["artist"],
            "title": a["title"],
            "extra_titles": a["extra_titles"],
            "label": a["label"],
            "release_year": a["release_year"],
            "recorded": a["recorded"],
            "year": a["year"],
            "year_to": a["year_to"],
            "status": a["status"],
            # Covers are not rehosted: the Pages build (resolve_covers.py) turns
            # cover_rid into a Cover Art Archive link.
            "cover": None,
            "cover_rid": NY_COVER_RIDS.get(str(a["rank"])),
            "source": a.get("source"),
            "wikipedia": a["wikipedia"],
            "discogs": a.get("discogs"),
            "notes": a["notes"],
            "personnel": [
                {"musician": c["musician_id"], "name": c["name"], "instruments": c["instruments"],
                 "leader": c.get("leader", False),
                 "wiki": c.get("wiki"), "discogs_id": c.get("discogs_id"), "namesake": c.get("namesake", False)}
                for c in a["personnel"]
            ],
        })
    meta = {
        "source": newyorker.URL,
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    (DATA / "albums.json").write_text(json.dumps({**meta, "albums": out_albums}, indent=1, ensure_ascii=False))
    (DATA / "musicians.json").write_text(json.dumps({**meta, "musicians": musicians}, indent=1, ensure_ascii=False))
    (DATA / "failures.json").write_text(json.dumps({**meta, "failures": failures}, indent=1, ensure_ascii=False))

    ok = sum(1 for a in albums if a["status"] == "ok")
    log(f"\n{ok}/{len(albums)} albums with personnel, {len(musicians)} musicians, "
        f"{len(failures)} entries in data/failures.json")
    return 0


def _release_from_file(directory: Path, rank: int) -> tuple[dict | None, list[str]]:
    path = directory / f"{rank:03d}.json"
    if not path.exists():
        return None, [f"no file {path.name}"]
    data = json.loads(path.read_text())
    if not data.get("release_id"):
        return None, [data.get("reason", "no release")] + data.get("tried", [])
    creds = []
    for p in data.get("personnel", []):
        name = clean_display_name(p.get("name", ""))
        insts = [i.lower() for i in p.get("instruments", [])]
        if not name or not looks_like_person(name) or not is_playing_credit(insts):
            continue
        creds.append({"name": name, "wiki": None, "discogs_id": p.get("discogs_id"),
                      "namesake": bool(p.get("namesake")), "instruments": insts})
    release = {"id": data["release_id"], "uri": data.get("url"), "title": data.get("title"),
               "year": data.get("year"), "_credits": creds}
    return release, []


def discogs_fallback(albums: list[dict], cache: Path | None, failures: list[dict],
                     directory: Path | None = None) -> None:
    """Fill albums that Wikipedia couldn't cover from Discogs release credits.
    Wikipedia wins wherever it produced personnel."""
    todo = [a for a in albums if a["status"] != "ok"]
    if not todo:
        return
    dg = None if directory else Discogs(cache / "discogs" if cache else None)
    log(f"\nDiscogs fallback for {len(todo)} albums" + (f" (from {directory})" if directory else ""))
    for album in todo:
        label = f"#{album['rank']} {album['artist']} – {album['title']}"
        try:
            if directory:
                release, tried = _release_from_file(directory, album["rank"])
            else:
                release, tried = find_release(dg, album, album["leaders"])
        except DiscogsUnavailable as exc:
            log(f"  Discogs unavailable, skipping the fallback: {exc}")
            failures.append({"stage": "discogs", "reason": "Discogs unavailable; fallback skipped", "detail": str(exc)})
            return
        except requests.RequestException as exc:
            failures.append({"stage": "discogs", "rank": album["rank"], "album": label,
                             "reason": "request failed", "detail": str(exc)})
            continue
        if not release or not release["_credits"]:
            failures.append({"stage": "discogs", "rank": album["rank"], "album": label,
                             "reason": "no Discogs release with personnel credits", "tried": tried})
            log(f"  miss  {label}")
            continue
        album["personnel"] = release["_credits"]
        for c in album["personnel"]:
            c["source_page"] = f"discogs:{release['id']}"
        album["discogs"] = {
            "id": release["id"],
            "url": release.get("uri") or f"https://www.discogs.com/release/{release['id']}",
            "title": release.get("title"),
            "year": release.get("year"),
        }
        album["status"] = "ok"
        album["source"] = "discogs"
        failures.append({"stage": "review", "rank": album["rank"], "album": label,
                         "reason": "personnel from Discogs (Wikipedia had none); check the release",
                         "discogs": album["discogs"]["url"]})
        log(f"  ok    {label} -> discogs {release['id']} ({len(album['personnel'])} musicians)")


# Hand-entered: the instrument of leaders whose own credit is missing from the
# source page (Discogs often lists the headliner only as the main artist).
LEADER_INSTRUMENTS = {
    "Billie Holiday": ["vocals"],
    "Charlie Christian": ["electric guitar"],
    "James P. Johnson": ["piano"],
    "Thelonious Monk": ["piano"],
    "Ella Fitzgerald": ["vocals"],
    "Abbey Lincoln": ["vocals"],
    "Frank Sinatra": ["vocals"],
}


def add_missing_leaders(albums: list[dict], failures: list[dict]) -> None:
    """The person the list credits plainly played on the record; add them
    when the source's credits leave them out (only when we know their
    instrument, from LEADER_INSTRUMENTS)."""
    for a in albums:
        if not a["personnel"]:
            continue
        present = {name_key(c["name"]) for c in a["personnel"]}
        for leader in a.get("leaders") or newyorker.leaders(a["artist"]):
            if name_key(leader) in present:
                continue
            label = f"#{a['rank']} {a['artist']} – {a['title']}"
            if leader in LEADER_INSTRUMENTS:
                a["personnel"].append({"name": leader, "wiki": None, "instruments": LEADER_INSTRUMENTS[leader],
                                       "source_page": "list"})
                failures.append({"stage": "review", "rank": a["rank"], "album": label,
                                 "reason": f"leader {leader} missing from source credits; added from the list"})
            else:
                failures.append({"stage": "review", "rank": a["rank"], "album": label,
                                 "reason": f"leader {leader} missing from source credits"})


def build_musicians(albums: list[dict], wiki: Wiki, failures: list[dict]) -> list[dict]:
    """Give every credit a musician id, merging name variants.

    Identity is the Wikipedia article the name links to, after following
    redirects ("Julian Adderley" and "Cannonball Adderley" land on the same
    page). Unlinked names are matched on a normalised name key; if that key
    belongs to exactly one linked musician they are merged into it.
    """
    credits = [c for a in albums for c in a["personnel"]]
    linked = sorted({c["wiki"] for c in credits if c["wiki"]})
    resolved = wiki.resolve_redirects(linked) if linked else {}

    key_to_wiki: dict[str, set] = defaultdict(set)
    for c in credits:
        if c["wiki"]:
            c["wiki"] = resolved.get(c["wiki"], c["wiki"])
            key_to_wiki[name_key(c["name"])].add(c["wiki"])
            key_to_wiki[name_key(c["wiki"].split(" (")[0])].add(c["wiki"])

    # Discogs credits: one identity per Discogs artist id. Attach an id to a
    # Wikipedia musician when the names match a single linked musician and
    # they play the same kind of instrument (so the saxophonist "Bill Evans"
    # on Discogs is not folded into the pianist). Discogs adds "(3)"-style
    # suffixes even to famous players, so its namesake flag is not used here.
    def families(c):
        return {instrument_family(i) for i in c["instruments"]} - {"Other", "Arranger/leader"}

    wiki_families: dict[str, set] = defaultdict(set)
    for c in credits:
        if c["wiki"]:
            wiki_families[c["wiki"]] |= families(c)
    by_discogs: dict = defaultdict(list)
    for c in credits:
        if not c["wiki"] and c.get("discogs_id"):
            by_discogs[c["discogs_id"]].append(c)
    for did, group in by_discogs.items():
        fams = set().union(*(families(c) for c in group))
        cands = set()
        for c in group:
            cands |= key_to_wiki.get(name_key(c["name"]), set())
        cands = {w for w in cands if not fams or not wiki_families[w] or fams & wiki_families[w]}
        target = next(iter(cands)) if len(cands) == 1 else None
        if len(cands) > 1:
            failures.append({"stage": "names", "name": group[0]["name"], "discogs_id": did,
                             "reason": "Discogs name matches several Wikipedia musicians; kept separate",
                             "candidates": sorted(cands)})
        for c in group:
            c["identity"] = target or f"discogs:{did}"
            if target:
                c["wiki"] = target
                c["merged_by_name"] = True

    for c in credits:
        if c.get("identity"):
            continue
        if not c["wiki"]:
            cands = key_to_wiki.get(name_key(c["name"]), set())
            if len(cands) == 1:
                c["wiki"] = next(iter(cands))
                c["merged_by_name"] = True
            elif len(cands) > 1:
                failures.append({"stage": "names", "name": c["name"],
                                 "reason": "unlinked name matches several musicians; kept separate",
                                 "candidates": sorted(cands)})
        c["identity"] = c["wiki"] or "name:" + name_key(c["name"])

    people: dict[str, dict] = {}
    for a in albums:
        # Leader = a person named in the list's artist credit ("Charlie Haden
        # and Hank Jones" -> both). Groups with no named leader (Modern Jazz
        # Quartet, World Saxophone Quartet) have none.
        leader_keys = {name_key(n) for n in (a.get("leaders") or newyorker.leaders(a["artist"]))}
        for c in a["personnel"]:
            c["leader"] = bool(leader_keys & {name_key(c["name"]), name_key((c["wiki"] or "").split(" (")[0])})
            p = people.setdefault(c["identity"], {
                "names": Counter(), "albums": [], "instruments": Counter(),
                "families": Counter(), "wiki": c["wiki"], "leader_albums": [],
            })
            if c["leader"] and a["id"] not in p["leader_albums"]:
                p["leader_albums"].append(a["id"])
            p["names"][clean_display_name(c["name"])] += 1
            if a["id"] not in p["albums"]:
                p["albums"].append(a["id"])
            for i, inst in enumerate(c["instruments"]):
                p["instruments"][inst] += 1
                fam = instrument_family(inst)
                # The first instrument listed is usually the main one.
                weight = 2 if i == 0 else 1
                if fam in ("Other", "Arranger/leader"):
                    weight *= 0.1  # only wins if nothing else is known
                p["families"][fam] += weight

    used_ids: set[str] = set()
    out = []
    for identity, p in people.items():
        if p["wiki"]:
            name = p["wiki"].split(" (")[0]  # "Bill Evans (saxophonist)" -> "Bill Evans"
        else:
            name = p["names"].most_common(1)[0][0]
        mid = slug(p["wiki"] or name)
        while mid in used_ids:
            mid += "-x"
        used_ids.add(mid)
        p["id"] = mid
        family = p["families"].most_common(1)[0][0] if p["families"] else "Other"
        variants = sorted(n for n in p["names"] if n != name)
        out.append({
            "id": mid,
            "name": name,
            "wikipedia": "https://en.wikipedia.org/wiki/" + p["wiki"].replace(" ", "_") if p["wiki"] else None,
            "primary_family": family,
            "instruments": [i for i, _ in p["instruments"].most_common()],
            "albums": p["albums"],
            "album_count": len(p["albums"]),
            "leader_albums": p["leader_albums"],
            "leader_count": len(p["leader_albums"]),
            "name_variants": variants,
        })
        if identity.startswith("name:"):
            failures.append({"stage": "names", "name": name,
                             "reason": "no Wikipedia link or Discogs id; identified by name only",
                             "albums": p["albums"]})
    for a in albums:
        for c in a["personnel"]:
            c["musician_id"] = people[c["identity"]]["id"]
    out.sort(key=lambda m: (-m["album_count"], m["name"]))
    return out


if __name__ == "__main__":
    raise SystemExit(main())
