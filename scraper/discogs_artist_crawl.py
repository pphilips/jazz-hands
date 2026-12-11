"""Pre-crawl an artist-seeded Discogs graph for the artist-led prototype.

Usage: DISCOGS_TOKEN=... python crawl.py SEED_ARTIST_ID OUT.json [N_BANDMATES] [CAP]
Writes compact raw releases (the page normalizes them, same as live mode).
"""
import hashlib, json, os, re, sys, time
from collections import Counter
from pathlib import Path
import requests

API = "https://api.discogs.com"
CACHE = Path("/home/user/crawl/cache"); CACHE.mkdir(exist_ok=True)
S = requests.Session()
S.headers["User-Agent"] = "jazz-hands-artist/0.1 (+https://github.com/pphilips/jazz-hands)"
S.headers["Authorization"] = f"Discogs token={os.environ['DISCOGS_TOKEN']}"
calls = 0

def get(path, **params):
    global calls
    f = CACHE / (hashlib.sha1(json.dumps([path, params], sort_keys=True).encode()).hexdigest() + ".json")
    if f.exists():
        return json.loads(f.read_text())
    for attempt in range(6):
        r = S.get(API + path, params=params, timeout=30); calls += 1
        if r.status_code == 429 or r.status_code >= 500:
            time.sleep(15 * (attempt + 1)); continue
        data = {} if r.status_code == 404 else (r.raise_for_status() or r.json())
        break
    else:
        raise RuntimeError(path)
    f.write_text(json.dumps(data))
    rem = int(r.headers.get("X-Discogs-Ratelimit-Remaining", 60) or 60)
    time.sleep(1.05 if rem > 5 else 10)
    return data

SKIP_FMT = re.compile(r"\b(Comp|Single|Smplr|Promo|Mixed|Unofficial)\b")

def list_releases(aid, cap):
    items, page = [], 1
    while page <= 3:
        d = get(f"/artists/{aid}/releases", per_page=100, page=page, sort="year")
        items += d.get("releases", [])
        if page >= d.get("pagination", {}).get("pages", 1): break
        page += 1
    keep = [r for r in items if r.get("role") in ("Main", "Appearance")
            and r.get("artist", "") != "Various" and not SKIP_FMT.search(r.get("format", ""))]
    seen, out = set(), []
    for r in keep:
        k = r.get("main_release") or r["id"]
        key = (r["title"].lower(), r.get("role"))
        if k in seen or key in seen: continue
        seen.add(k); seen.add(key); out.append(r)
    main = [r for r in out if r["role"] == "Main"][:25]
    app = [r for r in out if r["role"] == "Appearance"]
    room = max(0, cap - len(main))
    if len(app) > room:
        step = len(app) / room if room else 1
        app = [app[int(i * step)] for i in range(room)]
    return main + app, len(out)

def compact(rel, thumb):
    credits = []
    for e in rel.get("extraartists", []) or []:
        credits.append({"id": e.get("id"), "name": e.get("name"), "anv": e.get("anv") or None, "role": e.get("role", ""), "tracks": e.get("tracks") or None})
    for t in rel.get("tracklist", []) or []:
        for e in t.get("extraartists", []) or []:
            credits.append({"id": e.get("id"), "name": e.get("name"), "anv": e.get("anv") or None, "role": e.get("role", ""), "tracks": t.get("position") or "t"})
    imgs = rel.get("images") or []
    return {
        "id": rel["id"], "master": rel.get("master_id") or None, "title": rel.get("title"),
        "year": rel.get("year") or None, "artists_sort": rel.get("artists_sort"),
        "artists": [{"id": a.get("id"), "name": a.get("name"), "anv": a.get("anv") or None, "join": a.get("join") or ""} for a in rel.get("artists", [])],
        "credits": credits,
        "formats": [f.get("name") for f in rel.get("formats", [])] + sum([f.get("descriptions", []) for f in rel.get("formats", [])], []),
        "labels": [l.get("name") for l in rel.get("labels", [])][:2],
        "thumb": thumb or (imgs[0].get("uri150") if imgs else None),
        "cover": (imgs[0].get("uri") if imgs else None),
    }

NON_PLAY = re.compile(r"produc|engineer|mix|master|liner|photo|design|art|cover|supervis|reissue|compil|a&r|executive|recorded|editor|layout|written|lyrics|composed|publish", re.I)

def crawl_artist(aid, cap, out):
    a = get(f"/artists/{aid}")
    lst, total = list_releases(aid, cap)
    ids = []
    for r in lst:
        rid = r.get("main_release") if r["type"] == "master" else r["id"]
        if not rid: continue
        if str(rid) not in out["releases"]:
            rel = get(f"/releases/{rid}")
            if not rel.get("id"): continue
            out["releases"][str(rid)] = compact(rel, r.get("thumb"))
        ids.append(rid)
    out["artists"][str(aid)] = {"id": aid, "name": a.get("name"), "profile": (a.get("profile") or "")[:400], "releases": ids, "total": total}
    print(f"  {a.get('name')}: {len(ids)} of {total} records, calls so far {calls}", flush=True)

def main():
    seed, path = int(sys.argv[1]), sys.argv[2]
    nb = int(sys.argv[3]) if len(sys.argv) > 3 else 20
    cap = int(sys.argv[4]) if len(sys.argv) > 4 else 40
    out = {"seed": seed, "artists": {}, "releases": {}}
    crawl_artist(seed, 90, out)
    cnt, names = Counter(), {}
    for rid in out["artists"][str(seed)]["releases"]:
        rel = out["releases"][str(rid)]
        people = {c["id"] for c in rel["credits"] if c["id"] and not NON_PLAY.search(c["role"])}
        people |= {a["id"] for a in rel["artists"] if a["id"]}
        for p in people - {seed}:
            cnt[p] += 1
    for c in out["releases"].values():
        for x in c["credits"] + c["artists"]:
            names[x["id"]] = x["name"]
    picks = [p for p, n in cnt.most_common() if n >= 2 and p not in (194,)][:nb]
    print("bandmates:", [(names.get(p), cnt[p]) for p in picks], flush=True)
    for p in picks:
        try:
            crawl_artist(p, cap, out)
        except Exception as e:
            print("  fail", p, e, flush=True)
        Path(path).write_text(json.dumps(out, separators=(",", ":")))
    Path(path).write_text(json.dumps(out, separators=(",", ":")))
    print("done", len(out["artists"]), "artists", len(out["releases"]), "releases", calls, "calls")

main()
