"""Build the "who begat whom" lineage files: each player's mentor and protégés.

A player's mentor is the bandleader they apprenticed with: over the first ten
years of their sideman credits, every leader they recorded for scores points
for each record together, weighted by how often that record was reissued
(log of the reissue count, a free popularity proxy) and fading for later years
(x0.85 a year). The top leader is the mentor; the runner-up is kept as "also".
Rules: compilations are skipped; a mentor must have started recording before
the protégé; mentors and protégés are people, not collectives (bands named
after a member count as that member). The record shown for a pair is their
most reissued record together, which is the one worth hearing.

Usage: python build_lineage.py INDEX_DIR OUT_DIR BAND_FOLDS_JSON [GROUPS_JSON]
  INDEX_DIR        records.json, players.json, edges.tsv, versions.json
  OUT_DIR          writes OUT_DIR/lin/<pid % SHARDS>.json, lin/s/<xx>.json, lin/meta.json
  BAND_FOLDS_JSON  {band_id: member_id} from band_folds.py
  GROUPS_JSON      optional [artist ids that are groups] from discogs_groups.py
"""
import collections, json, math, re, sys, unicodedata
from pathlib import Path

SHARDS = 256
WINDOW, DECAY, MIN_CREDITS = 10, 0.85, 8
COMP = re.compile(r"best of|greatest|collection|complete|essential|anthology|giganti|masters of|very best|hits|compilation|retrospect|platinum|ultimate|definitive|classics|story|years|sessions|integral|chronolog|selected|recordings|portrait|gold|archive|box|^the music of|jazz (masters|giants|legends)|volume|vol\.", re.I)
BAD = re.compile(r"^(various|unknown|anonymous|no artist|traditional)", re.I)
# "Charlie Parker All-Stars", "The Benny Green Trio", "Count Basie And His Orchestra"
BAND = re.compile(r"^(?:the\s+)?(.*?)(?:'s)?\s*(?:&|and|with)?\s*(?:his|her|the)?\s*(?:new\s+|original\s+|modern\s+|all[- ]star\s+)?"
                  r"(quintet|quartet|trio|sextet|septet|octet|nonet|tentet|all[- ]?stars|orchestra|big band|band|group|ensemble|combo|jazz messengers|messengers|rhythm|orch\.?)$", re.I)
# Without the artists dump, catch the obvious collectives by name.
GROUPISH = re.compile(r"\b(orchestra|orch\.|band|quintet|quartet|trio|sextet|septet|octet|ensemble|group|all[- ]?stars|choir|chorus|singers|brothers|sisters|project|collective|experience|unit|report|messengers|school|college|university|academy)\b", re.I)


def base(n):
    return re.sub(r"\s*\(\d+\)$", "", n or "").strip()


def norm(s):
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9 ]+", " ", s)


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    recs = json.loads((src / "records.json").read_text())
    names = json.loads((src / "players.json").read_text())
    ver = json.loads((src / "versions.json").read_text())
    folds = {int(k): int(v) for k, v in json.loads(Path(sys.argv[3]).read_text()).items()}
    groups = set(json.loads(Path(sys.argv[4]).read_text())) if len(sys.argv) > 4 else None

    raw = collections.defaultdict(list)    # pid -> [(rid, lead)]
    lineup = collections.defaultdict(list)  # rid -> [(pid, lead)]
    for line in open(src / "edges.tsv", encoding="utf-8"):
        p, r, kind, _ = line.rstrip("\n").split("\t")
        p, r = int(p), int(r)
        raw[p].append((r, kind == "L"))
    ncred = {p: len(v) for p, v in raw.items()}
    # Fold "X Quintet" etc. into X when X is a player with credits of their own.
    by_name = collections.defaultdict(list)
    for k, v in names.items():
        by_name[base(v).lower()].append(int(k))
    for k, v in names.items():
        k = int(k)
        if k in folds:
            continue
        m = BAND.match(base(v))
        if m and m.group(1):
            c = by_name.get(m.group(1).strip().lower())
            if c:
                q = max(c, key=lambda x: ncred.get(x, 0))
                if q != k and ncred.get(q, 0) >= 5:
                    folds[k] = q
    F = lambda p: folds.get(p, p)
    def is_group(p):
        if groups is not None and p in groups:
            return True
        return bool(GROUPISH.search(base(names.get(str(p), ""))))
    def ok(p):
        return not BAD.match(names.get(str(p), "")) and not is_group(p)

    def year(r):
        y = recs[str(r)][1]
        return int(y) if y and y.isdigit() and 1900 < int(y) < 2030 else None
    def pop(r):
        m = recs[str(r)][2]
        return ver.get(str(m), 1) if m else 1

    cred = collections.defaultdict(set)    # folded pid -> {(year, rid, lead)}
    for p, cs in raw.items():
        fp = F(p)
        for r, lead in cs:
            y = year(r)
            if y and not COMP.search(recs[str(r)][0] or ""):
                cred[fp].add((y, r, lead))
                lineup[r].append((fp, lead))
    def debut(p):
        ys = sorted(y for y, _, _ in cred.get(p, ()))
        for i, y in enumerate(ys):
            if sum(1 for z in ys[i:i + 4] if z <= y + 5) >= 3:
                return y
        return ys[0] if ys else None
    deb = {p: debut(p) for p in cred}
    fame = collections.Counter()
    for p, cs in cred.items():
        for _, r, lead in cs:
            fame[p] += pop(r) * (1 if lead else 0.3)

    mentors = {}   # pid -> [(mentor, score, rid)] top 2
    for p, cs in cred.items():
        if len(cs) < MIN_CREDITS or not ok(p) or deb[p] is None:
            continue
        d = deb[p]
        sc, ex = collections.Counter(), {}
        for y, r, lead in cs:
            if lead or y < d or y > d + WINDOW:
                continue
            ls = {q for q, l in lineup[r] if l} - {p}
            ls = [q for q in ls if ok(q) and deb.get(q) is not None and deb[q] < d]
            if not ls:
                continue
            w = math.log1p(pop(r)) * DECAY ** (y - d)
            for q in ls:
                sc[q] += w / len(ls)
                if q not in ex or pop(r) > pop(ex[q]):
                    ex[q] = r
        if sc:
            top = sc.most_common(2)
            if len(top) > 1 and top[1][1] < 0.3 * top[0][1]:
                top = top[:1]
            mentors[p] = [(q, s, ex[q]) for q, s in top]

    kids = collections.defaultdict(list)
    for p, m in mentors.items():
        kids[m[0][0]].append(p)
    nodes = set(mentors) | set(kids)
    nm = lambda p: base(names.get(str(p), "?"))
    def rec(r):
        t = recs[str(r)]
        return [r, t[0][:90], year(r) or 0, t[2] or 0]
    # Each well-known player's own best-known records as leader (one per album),
    # shown on the lift as clues to who the mystery mentor is.
    def led(p, n):
        seen, out = set(), []
        for y, r, lead in sorted(cred.get(p, ()), key=lambda x: -pop(x[1])):
            if not lead:
                continue
            m = recs[str(r)][2] or ("t", (recs[str(r)][0] or "").lower())
            if m in seen:
                continue
            seen.add(m)
            out.append(rec(r))
            if len(out) == n:
                break
        return out
    shards = [dict(players={}, alias={}) for _ in range(SHARDS)]
    for p in nodes:
        m = mentors.get(p, [])
        ks = sorted(kids.get(p, []), key=lambda c: -fame[c])
        shards[p % SHARDS]["players"][p] = {
            "n": nm(p), "d": deb.get(p) or 0, "f": round(fame[p]), "r": led(p, 5) if kids.get(p) and fame[p] >= 500 else [],
            "m": [[q, nm(q)] + rec(r) for q, _, r in m],
            "k": [[c, nm(c), deb[c] or 0, len(kids.get(c, ()))] + rec(mentors[c][0][2]) + (led(c, 1)[:1] if j < 8 else []) for j, c in enumerate(ks)],
        }
    for a, p in folds.items():
        if p in nodes:
            shards[a % SHARDS]["alias"][a] = p
    lin = out / "lin"
    (lin / "s").mkdir(parents=True, exist_ok=True)
    total = 0
    for i, sh in enumerate(shards):
        b = json.dumps(sh, separators=(",", ":"), ensure_ascii=False).encode()
        total += len(b)
        (lin / f"{i}.json").write_bytes(b)
    # Name search: first two letters of each name word -> [pid, name, debut, protégés]
    buckets = collections.defaultdict(list)
    for p in nodes:
        n = nm(p)
        row = [p, n, deb.get(p) or 0, len(kids.get(p, ())), round(fame[p])]
        for w in set(norm(n).split()):
            if len(w) >= 2:
                buckets[w[:2]].append(row)
    for k, v in buckets.items():
        v.sort(key=lambda x: -x[4])
        (lin / "s" / f"{k}.json").write_text(json.dumps([x[:4] for x in v], separators=(",", ":"), ensure_ascii=False))
    # Starting points: the players with the most protégés who themselves have a mentor.
    starts = sorted((p for p in kids if p in mentors), key=lambda p: -len(kids[p]) * math.log1p(fame[p]))[:60]
    (lin / "meta.json").write_text(json.dumps({"shards": SHARDS, "players": len(nodes), "with_mentor": len(mentors),
                                               "starts": [[p, nm(p)] for p in starts],
                                               "source": "Discogs data dump 2026-12-01"}, ensure_ascii=False))
    print(f"lineage: {len(nodes)} players, {len(mentors)} with a mentor, {len(folds)} folds, {total/1e6:.1f} MB in {SHARDS} shards")


main()
