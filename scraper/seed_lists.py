"""Match curated album lists (scraper/seeds/<id>.tsv) to records in the player
shards, for the record browser's start crate (album.html).

Usage: python seed_lists.py INDEX_DIR SHARD_DIR [ID ...]
INDEX_DIR is the unpacked dump index (records.json, players.json, versions.json);
SHARD_DIR is build_player_shards.py's output for it, used to pick a player id
whose file holds each record.
Writes data/seeds/<id>.json = {"id","name","source","blurb","albums":[[rid,pid,artist,title,year],...]}
in list order (unmatched entries dropped), adds each list to data/seeds/index.json,
and prints a match report to stderr. Matching: records whose title shares words with the list title
and whose leader names share a word with the list artist, scored by title
similarity and year.
"""
import json, re, sys, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LISTS = {
    "chinen": dict(name="Playing Changes (Nate Chinen)",
                   source="https://www.playingchangesbook.com/essentialalbums",
                   blurb="From Nate Chinen's 129 essential albums of the 21st century, 2000 to 2007."),
    "jazzpoll": dict(name="Jazz Critics Poll (NPR)",
                     source="https://artsfuse.org/267021/looking-back-at-the-francis-davis-jazz-poll-winners-2006-2022-and-memoirs-of-a-pollwatcher/",
                     blurb="Francis Davis's critics poll, run by NPR Music 2013 to 2020: each year's top 10 since 2013, and the winners back to 2006."),
    "kmhd": dict(name="KMHD Portland picks",
                 source="https://www.kmhd.org/tag/records-we-love/",
                 blurb="KMHD staff favorites of each year 2021 to 2025, plus their Records We Love."),
    "wwoz": dict(name="WWOZ New Orleans hosts",
                 source="https://www.wwoz.org/1285241-wwoz-hosts-favorite-recordings-2025",
                 blurb="Jazz picks from the WWOZ hosts' favorite recordings of 2024 and 2025."),
    "kuvo": dict(name="KUVO Denver: the O'Zone Dozen",
                 source="https://www.kuvo.org/news/a-carton-of-lps-the-ozone-dozen-2025",
                 blurb="KUVO host Andy O's twelve favorite albums of 2025, plus honorable mentions."),
    "kcck": dict(name="KCCK Iowa Top 88",
                 source="https://www.kcck.org/?p=43391",
                 blurb="Jazz 88.3 KCCK's top 88 jazz releases of 2025 and 2024."),
    "jazzfm91": dict(name="JAZZ.FM91 Toronto",
                     source="https://jazz.fm/jazz-fm91-presents-the-best-albums-of-2025/",
                     blurb="JAZZ.FM91's best albums of 2024 and 2025."),
}

def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = s.replace("'", "").replace("\u2019", "")
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", s)).strip()

STOP = {"the", "a", "an", "and", "of", "vol", "volume", "live", "at", "in", "edition", "remastered", "deluxe"}
NUM = {"one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "i": "1", "ii": "2", "iii": "3", "iv": "4"}
def words(s):
    s = re.sub(r"\[[^\]]*\]", " ", s)
    ws = [NUM.get(w, w.lstrip("0") or w) for w in norm(s).split()]
    return [w for w in ws if w not in STOP] or ws

def sim(a, b):
    x, y = set(words(a)), set(words(b))
    if not x or not y: return 0
    j = len(x & y) / len(x | y)
    # A list title is often a shortened form of the Discogs title, or vice versa.
    c = len(x & y) / min(len(x), len(y))
    wa, wb = words(a), words(b)
    if wa == wb[:len(wa)] or wb == wa[:len(wb)]:       # "Reverence" for "Reverence (A Tribute To ...)"
        return max(j, 0.85)
    return max(j, 0.85 * c if min(len(x), len(y)) >= 2 or len(x) == len(y) else 0)

GENERIC = {"the", "and", "trio", "quartet", "quintet", "sextet", "septet", "octet", "orchestra", "band", "big",
           "group", "ensemble", "singers", "fellowship", "unit", "with", "s", "of", "his", "her", "featuring", "feat"}
def name_words(s):
    s = re.sub(r"\s*\(\d+\)$", "", s).replace("'s ", " ").replace("\u2019s ", " ")
    return frozenset(w for w in norm(s).split() if w not in GENERIC and len(w) > 1)

def artist_parts(artist):
    """The credited artist and each person or band named in it, as word sets."""
    parts = [artist] + re.split(r"\s*(?:/|,|&|\+| and | with |\bfeat\.?)\s*", artist)
    return {name_words(p) for p in parts} - {frozenset()}

def same_artist(parts, leader):
    """One name holds the other ("Linda Oh" in "Linda May Han Oh"), or they share two words."""
    return any(p <= leader or leader <= p or len(p & leader) >= 2 for p in parts if leader)

class Index:
    def __init__(self, idx_dir, shard_dir):
        d = Path(idx_dir)
        self.recs = json.loads((d / "records.json").read_text())
        self.names = json.loads((d / "players.json").read_text())
        self.ver = json.loads((d / "versions.json").read_text())
        self.shard_dir = Path(shard_dir)
        self.by_word = {}
        for rid, r in self.recs.items():
            if not r[3]: continue           # no leader: compilations and the like
            for w in set(words(r[0])):
                self.by_word.setdefault(w, []).append(rid)

    def candidates(self, artist, title, year):
        parts = artist_parts(artist)
        tw = sorted(set(words(title)), key=lambda w: len(self.by_word.get(w, [])))
        pool = set()
        for w in tw[:2]: pool.update(self.by_word.get(w, []))
        out = []
        for rid in pool:
            r = self.recs[rid]
            if not any(same_artist(parts, name_words(self.names.get(str(p), ""))) for p in r[3]): continue
            s = sim(title, r[0])
            y = int(r[1]) if (r[1] or "").isdigit() else 0
            if year and y and abs(y - year) <= 1: s += 0.1
            elif year and y and y < year - 3: s -= 0.15     # an older record of the same name
            s += 0.0001 * min(self.ver.get(str(r[2]), 1), 100)
            out.append((s, int(rid), r[0]))
        return sorted(out, reverse=True)

    def holders(self, rids):
        """rid -> a player id whose shard lists that record (leaders first)."""
        want, found = set(rids), {}
        for f in sorted(self.shard_dir.glob("p/*.json")):
            sh = json.loads(f.read_text())
            hit = want & {int(r) for r in sh["records"]}
            if not hit: continue
            for pid, rs in sh["players"].items():
                for rid in hit & set(rs):
                    lead = any(m[0] == int(pid) and m[1] for m in sh["records"][str(rid)][4])
                    if rid not in found or (lead and not found[rid][1]):
                        found[rid] = (int(pid), lead)
        return {r: p for r, (p, _) in found.items()}

def read_tsv(path):
    rows = []
    for line in path.read_text().splitlines():
        if not line.strip() or line.startswith("#"): continue
        f = line.split("\t") + ["", ""]
        rows.append((f[0], f[1], int(f[2]) if f[2].strip() else None))
    return rows

def main():
    ix = Index(sys.argv[1], sys.argv[2])
    ids = sys.argv[3:] or list(LISTS)
    out_dir = ROOT / "data" / "seeds"
    out_dir.mkdir(parents=True, exist_ok=True)
    picks = {}
    for lid in ids:
        rows = read_tsv(ROOT / "scraper" / "seeds" / f"{lid}.tsv")
        print(f"\n== {lid}", file=sys.stderr)
        res = []
        for artist, title, year in rows:
            c = ix.candidates(artist, title, year)
            s, rid, got = c[0] if c else (0, None, "")
            ok = s >= 0.5
            print(f"{'OK ' if ok else '-- '}{s:.2f} {artist} / {title} -> {got} {rid or ''}", file=sys.stderr)
            res.append((artist, title, year, rid if ok else None))
        picks[lid] = res
    hold = ix.holders({r[3] for res in picks.values() for r in res if r[3]})
    idx_path = out_dir / "index.json"
    index = json.loads(idx_path.read_text()) if idx_path.exists() else []
    for lid, res in picks.items():
        albums, seen = [], set()
        for artist, title, year, rid in res:
            if rid is None: continue
            if rid not in hold:
                print(f"   not in any shard: {artist} / {title} ({rid})", file=sys.stderr); continue
            if rid in seen: continue
            seen.add(rid)
            albums.append([rid, hold[rid], artist, title, year])
        print(f"{lid}: {len(albums)} of {len(res)} matched", file=sys.stderr)
        doc = dict(id=lid, **LISTS[lid], albums=albums)
        (out_dir / f"{lid}.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n")
        index = [e for e in index if e["id"] != lid] + [dict(id=lid, name=LISTS[lid]["name"], count=len(albums))]
    idx_path.write_text(json.dumps(index, ensure_ascii=False, indent=1) + "\n")

if __name__ == "__main__":
    main()
