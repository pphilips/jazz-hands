"""Match the New Yorker 100 (data/albums.json) to records in the dump index,
so the record browser (album.html) can open with their covers as a crate.

Usage: python album_starts.py DUMP_BASE_URL_OR_DIR > data/seeds/newyorker.json
Writes a seed list (see data/seeds/README.md): albums are
[rid, pid, artist, title, year, cover], pid = a player whose shard holds the record.
"""
import json, re, sys, unicodedata, urllib.request
from pathlib import Path

BASE = sys.argv[1].rstrip("/")
SHARDS = 8192
cache = {}

def shard(i):
    if i not in cache:
        if BASE.startswith("http"):
            with urllib.request.urlopen(f"{BASE}/p/{i}.json") as r:
                cache[i] = json.load(r)
        else:
            cache[i] = json.loads(Path(f"{BASE}/p/{i}.json").read_text())
    return cache[i]

STOP = {"the", "a", "and", "of", "vol", "volume", "complete", "best", "edition", "remastered", "deluxe"}
def words(s):
    s = s.replace("'", "").replace("\u2019", "")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", s)
    s = re.sub(r"['2019]", "", s)
    return [w for w in re.sub(r"[^a-z0-9]+", " ", s).split() if w not in STOP]

buckets = {}
def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", s)).strip()
def by_name(name):
    """Player ids for a name, via the search buckets (busiest first)."""
    name = re.sub(r"^the ", "", norm(name))
    name = re.sub(r" (trio|quartet|quintet|sextet|orchestra|band)$", "", name)
    k = name.split(" ")[0][:2]
    if k not in buckets:
        try:
            with urllib.request.urlopen(f"{BASE}/s/{k}.json") as r: buckets[k] = json.load(r)
        except Exception: buckets[k] = []
    hits = [(n, pid) for pid, nm, n in buckets[k] if norm(re.sub(r"\s*\(\d+\)$", "", nm)) == name]
    return [pid for n, pid in sorted(hits, reverse=True)[:2]]

def sim(a, b):
    x, y = set(words(a)), set(words(b))
    if not x or not y: return 0
    return len(x & y) / len(x | y)

albums = json.loads(Path(__file__).resolve().parent.parent.joinpath("data/albums.json").read_text())["albums"]
WRONG = {33, 51}   # matched to a different record by the same leader
out = []
for al in albums:
    ppl = [p for p in al.get("personnel", []) if p.get("discogs_id")]
    leads = [p for p in ppl if p.get("leader")] or ppl[:3]
    best = (0, None, None)
    pids = [p["discogs_id"] for p in leads] + by_name(al["artist"].split(" and ")[0].split(" & ")[0])
    for pid in dict.fromkeys(pids):
        sh = shard(pid % SHARDS)
        for rid in sh["players"].get(str(pid), []):
            rec = sh["records"][str(rid)]
            s = sim(al["title"], rec[0]) + (0.05 if rec[1] and al.get("year") and abs(rec[1] - al["year"]) < 3 else 0)
            s += 0.0001 * min(rec[2], 100)   # among equals, the best-known
            if s > best[0]: best = (s, rid, pid)
    ok = best[0] >= 0.39
    print(f"{al['rank']:3} {'OK ' if ok else '-- '}{best[0]:.2f} {al['artist']} / {al['title']} -> "
          f"{shard(best[2] % SHARDS)['records'][str(best[1])][0] if best[1] else ''}", file=sys.stderr)
    if ok and al["rank"] not in WRONG:
        out.append([best[1], best[2], al["artist"], al["title"], al.get("year") or 0, al.get("cover") or ""])
print(json.dumps({"id": "newyorker", "name": "The New Yorker’s 100",
                  "source": "https://www.newyorker.com/magazine/2008/05/19/100-essential-jazz-albums",
                  "blurb": "100 essential jazz albums, 2008",
                  "albums": out}, ensure_ascii=False, separators=(",", ":")))
