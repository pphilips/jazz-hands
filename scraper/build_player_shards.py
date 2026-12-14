"""Split the Discogs dump jazz index into small files the artist page fetches.

Usage: python build_player_shards.py INDEX_DIR OUT_DIR [BAND_FOLDS_JSON]
BAND_FOLDS_JSON (from band_folds.py) maps a band named after a member to that
member; the band's credits are counted as the member's, and the band itself
drops out of the graph and search.
INDEX_DIR holds records.json, players.json, edges.tsv, versions.json (from
dump_index_par.py). Writes:
  OUT_DIR/p/<pid % SHARDS>.json  players with 2+ records, their records and
                                 each record's lineup (leaders + best-connected
                                 sidemen), names and record counts for everyone
                                 referenced
  OUT_DIR/s/<key>.json           name search buckets (first 2 letters of a word)
  OUT_DIR/t/<key>.json           record title search buckets (first 3 letters of a word): [rid, pid
                                 whose shard holds it, title, leaders, year, reissues]
  OUT_DIR/roles.json             role strings, referenced by index
  OUT_DIR/lucky.json             [pid, records] for the 5,000 busiest players
  OUT_DIR/meta.json              shard count, build date, totals
"""
import collections, json, re, sys, unicodedata
from pathlib import Path

SHARDS = 8192
MAX_RECORDS = 120     # per player, records they led first, then best-known
MAX_SIDEMEN = 8       # per record lineup, besides leaders
MAX_ROLES = 600       # distinct role strings kept; rarer ones fall back to one word

BAND = re.compile(r"^(?:the\s+)?(.*?)(?:'s)?\s*(?:&|and|with)?\s*(?:his|her|the)?\s*(?:new\s+|original\s+|modern\s+|all[- ]star\s+)?"
                  r"(quintet|quartet|trio|sextet|septet|octet|nonet|tentet|all[- ]?stars|orchestra|big band|band|group|ensemble|combo|jazz messengers|messengers|orch\.?)$", re.I)
NON_PLAYING = re.compile(r"produc|engineer|mix|master|liner|notes|photo|design|art\b|artwork|cover|supervis|reissue|compil|a&r|executive|record|editor|layout|written|lyrics|compos|arrang|conduct|publish|translat|management|coordinat|assistant|booking|copyist|tracking|direct|concept|illustrat|graphics|other|edited|remix|programm|liner|dj|lacquer|cut by|technician|sleeve|presenter|host|narrat|interview")
PLAYING = re.compile(r"vocal|voice|singer|scat|trumpet|cornet|flugel|mellophone|trombone|euphonium|tuba|horn|sax|tenor|alto|baritone|soprano|reed|woodwind|clarinet|flute|piccolo|oboe|bassoon|piano|keyboard|organ|celest|harpsichord|rhodes|synth|wurlitzer|clavinet|harmonium|guitar|banjo|mandolin|oud|bass|drum|traps|percussion|conga|bongo|timbal|cymbal|tabla|cajon|shaker|tambourine|vibraphone|vibes|marimba|xylophone|violin|viola|cello|harp|strings|accordion|harmonica|electronics|turntable|performer|musician|instrument|featuring|band|orchestra|ensemble|whistl|choir|chorus|bells|glockenspiel|sitar|koto|kora|steel|pan|recorder|melodica|bandoneon|washboard|kazoo|lute|zither|ukulele|didgeridoo|bagpipe|cuica|berimbau|pandeiro|surdo|agogo|cabasa|guiro|maracas|claves|triangle|whistle|gong|timpani|celesta|ondes|theremin|sampler|loops")

def clean_role(role):
    parts = [p.strip().lower() for p in re.sub(r"\[[^\]]*\]", "", role).split(",")]
    keep = [p for p in parts if p and PLAYING.search(p) and not NON_PLAYING.search(p)]
    return ", ".join(dict.fromkeys(keep))

def norm(s):
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9 ]+", " ", s)

def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    recs = json.loads((src / "records.json").read_text())
    names = json.loads((src / "players.json").read_text())
    ver = json.loads((src / "versions.json").read_text())
    folds = {int(k): int(v) for k, v in json.loads(Path(sys.argv[3]).read_text()).items()} if len(sys.argv) > 3 else {}
    # Also fold "X Trio", "The X Quartet", "X & His Orchestra" etc. into X, so search
    # shows one Fred Hersch, not three: the same-named player with 5+ credits who is on
    # the band's records (most of them, if two are). James Taylor the singer isn't on
    # The James Taylor Quartet's records, so it stays apart.
    base = lambda s: re.sub(r"\s*\(\d+\)$", "", s).strip()
    by_name = collections.defaultdict(list)
    for k, v in names.items():
        by_name[base(v).lower()].append(int(k))
    cand = {}
    for k, v in names.items():
        k = int(k)
        if k in folds:
            continue
        m = BAND.match(base(v))
        c = [q for q in by_name.get(m.group(1).strip().lower(), []) if q != k] if m and m.group(1) else []
        if c:
            cand[k] = c
    watch = set(cand) | {q for c in cand.values() for q in c}
    ncred = collections.Counter(); recs_of = collections.defaultdict(set)
    for line in open(src / "edges.tsv", encoding="utf-8"):
        p, r, _ = line.split("\t", 2)
        p = int(p); ncred[p] += 1
        if p in watch:
            recs_of[p].add(int(r))
    nfold = 0
    for k, c in cand.items():
        q = max(c, key=lambda x: len(recs_of[k] & recs_of[x]))
        if recs_of[k] & recs_of[q] and ncred[q] >= 5:
            folds[k] = folds.get(q, q); nfold += 1
    print(f"band folds: {len(folds) - nfold} from the artists dump + {nfold} by name")
    lineup = collections.defaultdict(list)   # rid -> [(pid, isLeader, roleIdx)]
    precs = collections.defaultdict(list)    # pid -> [rid]
    role_n = collections.Counter()
    for line in open(src / "edges.tsv", encoding="utf-8"):
        p, r, kind, role = line.rstrip("\n").split("\t")
        lead = kind == "L"
        cr = clean_role(role)
        if not lead and not cr:
            continue
        p, r = int(p), int(r)
        p = folds.get(p, p)
        role_n[cr] += 1
        lineup[r].append((p, lead, cr))
        precs[p].append(r)
    # Keep the common role strings; a rare one becomes its first instrument word.
    roles = [r for r, _ in role_n.most_common(MAX_ROLES)]
    role_ix = {r: i for i, r in enumerate(roles)}
    def rix(cr):
        if not cr:
            if "" not in role_ix:
                role_ix[""] = len(roles); roles.append("")
            return role_ix[""]
        if cr in role_ix: return role_ix[cr]
        first = cr.split(", ")[0]
        if first not in role_ix:
            word = PLAYING.search(first).group(0)
            if word not in role_ix:
                role_ix[word] = len(roles); roles.append(word)
            role_ix[first] = role_ix[word]
        return role_ix[first]
    # Leader credits carry no instrument in the dump; borrow the player's most
    # common role from their other credits so Miles Davis reads as trumpet.
    usual = collections.defaultdict(collections.Counter)
    for mem in lineup.values():
        for p, l, cr in mem:
            if cr: usual[p][cr] += 1
    usual = {p: c.most_common(1)[0][0] for p, c in usual.items()}
    for r, mem in lineup.items():
        lineup[r] = [(p, l, rix(cr or usual.get(p, ""))) for p, l, cr in mem]
    nrec = {p: len(set(rs)) for p, rs in precs.items()}
    pop = lambda r: ver.get(str(recs[str(r)][2]), 1) if recs[str(r)][2] else 1
    out.mkdir(parents=True, exist_ok=True)
    (out / "p").mkdir(exist_ok=True); (out / "s").mkdir(exist_ok=True); (out / "t").mkdir(exist_ok=True)
    held = {}   # rid -> pid whose shard holds it (a leader where possible)
    shards = [dict(players={}, records={}, names={}) for _ in range(SHARDS)]
    expandable = 0
    for p, rs in precs.items():
        if nrec[p] < 2:
            continue
        expandable += 1
        rs = list(dict.fromkeys(rs))
        led = {r for r in rs if any(q == p and l for q, l, _ in lineup[r])}
        rs.sort(key=lambda r: (r not in led, -pop(r), recs[str(r)][1] or "9999"))
        rs = rs[:MAX_RECORDS]
        sh = shards[p % SHARDS]
        sh["players"][p] = [rid for rid in rs]
        for r in rs:
            if r not in held or (r in led and held[r][1] == 0):
                held[r] = (p, 1 if r in led else 0)
            if r in sh["records"]:
                continue
            members = {}
            for q, l, ri in lineup[r]:
                m = members.setdefault(q, [q, 0, []])
                m[1] |= l
                if roles[ri] and ri not in m[2]: m[2].append(ri)
            ms = list(members.values())
            leaders = [m for m in ms if m[1]]
            side = sorted((m for m in ms if not m[1]), key=lambda m: (m[0] != p, -nrec.get(m[0], 0)))
            kept = leaders + side[:MAX_SIDEMEN]
            t = recs[str(r)]
            # [title, year, popularity (reissue count), extra sidemen not shown, lineup, Discogs master id or 0]
            sh["records"][r] = [t[0][:80], int(t[1]) if (t[1] or "").isdigit() and int(t[1]) > 1800 else 0, pop(r),
                                max(0, len(side) - MAX_SIDEMEN),
                                [[m[0], 1 if m[1] else 0] + m[2][:2] for m in kept], t[2] or 0]
            for m in kept:
                sh["names"][m[0]] = [names.get(str(m[0]), "?"), nrec.get(m[0], 0)]
        sh["names"][p] = [names.get(str(p), "?"), nrec[p]]
    total = 0
    for i, sh in enumerate(shards):
        b = json.dumps(sh, separators=(",", ":"), ensure_ascii=False).encode()
        total += len(b)
        (out / "p" / f"{i}.json").write_bytes(b)
    # Name search: players with 2+ records, bucketed by the first two letters of each word.
    buckets = collections.defaultdict(list)
    for p, n in nrec.items():
        if n < 2: continue
        nm = names.get(str(p), "")
        keys = {w[:2] for w in norm(nm).split() if len(w) >= 2}
        for k in keys:
            buckets[k].append([p, nm, n])
    for k, v in buckets.items():
        v.sort(key=lambda x: -x[2])
        (out / "s" / f"{k}.json").write_text(json.dumps(v, separators=(",", ":"), ensure_ascii=False))
    # Title search: every record a page can open, one per master (or title and
    # leader), bucketed by the first two letters of each word in the title.
    stop = {"the", "and", "of", "in", "on", "at", "to", "a", "an", "vol", "no", "de", "la", "le", "for", "with", "is"}
    best = {}
    for r, (p, _) in held.items():
        t = recs[str(r)]
        leaders = [q for q, l, _ in lineup[r] if l]
        lead_nm = ", ".join(dict.fromkeys(re.sub(r"\s*\(\d+\)$", "", names.get(str(q), "")) for q in leaders))[:60]
        key = ("m", t[2]) if t[2] else ("t", norm(t[0]).strip(), lead_nm)
        row = [r, p, t[0][:80], lead_nm, int(t[1]) if (t[1] or "").isdigit() and int(t[1]) > 1800 else 0, pop(r)]
        if key not in best or row[5] > best[key][5]:
            best[key] = row
    tb = collections.defaultdict(list)
    for row in best.values():
        for k in {w[:3] for w in norm(row[2]).split() if len(w) >= 2 and w not in stop}:
            tb[k].append(row)
    tbytes = 0
    for k, v in tb.items():
        v.sort(key=lambda x: -x[5])
        b = json.dumps(v, separators=(",", ":"), ensure_ascii=False).encode()
        tbytes += len(b)
        (out / "t" / f"{k}.json").write_bytes(b)
    print(f"title search: {len(best)} records, {len(tb)} buckets, {tbytes/1e6:.0f} MB, biggest {max(len(v) for v in tb.values())} rows")
    # "Feeling lucky": every well-connected player gets a fame percentile among
    # players who debuted within 3 years of them (fame = reissues of the records
    # they're on, led records counting double). Players are stored in 200
    # percentile bins; the page picks a bin from a slider running from deep cuts
    # to the famous, then a player at random, so busy decades come up more.
    skip = re.compile(r"^(various|unknown|anonymous|no artist|traditional)", re.I)
    comp = re.compile(r"best of|greatest|collection|complete|essential|anthology|giganti|masters of|very best|hits|compilation|retrospect|platinum|ultimate|definitive|classics", re.I)
    fame, orig, debut, mates = collections.Counter(), collections.Counter(), {}, collections.defaultdict(set)
    for r, mem in lineup.items():
        t = recs[str(r)]
        if comp.search(t[0] or ""):
            continue
        y = int(t[1]) if (t[1] or "").isdigit() and int(t[1]) > 1900 else 0
        v = pop(r)
        ps = {q for q, _, _ in mem}
        for q, l, _ in mem:
            fame[q] += v * (1 if l else 0.5)
        for q in ps:
            orig[q] += 1
            if y and (q not in debut or y < debut[q]): debut[q] = y
            if len(ps) <= 30: mates[q] |= ps
    pool = [q for q, n in orig.items()
            if n >= 10 and len(mates[q]) > 20 and debut.get(q, 0) >= 1920 and not skip.match(names.get(str(q), ""))]
    by_year = collections.defaultdict(list)
    for q in pool: by_year[debut[q]].append(fame[q])
    import bisect
    cohort = {}
    for y in by_year:
        cohort[y] = sorted(f for yy in range(y - 3, y + 4) for f in by_year.get(yy, ()))
    BINS = 200
    bins = [[] for _ in range(BINS)]
    for q in pool:
        c = cohort[debut[q]]
        pct = bisect.bisect_left(c, fame[q]) / len(c)
        if pct >= 0.3: bins[min(BINS - 1, int(pct * BINS))].append(q)
    (out / "lucky.json").write_text(json.dumps({"bins": bins}, separators=(",", ":")))
    (out / "roles.json").write_text(json.dumps(roles, separators=(",", ":"), ensure_ascii=False))
    (out / "meta.json").write_text(json.dumps({"shards": SHARDS, "players": expandable, "records": len(lineup),
                                               "source": "Discogs data dump 2026-12-01"}))
    print(f"{expandable} expandable players, {len(lineup)} records, {len(roles)} roles, shards {total/1e6:.0f} MB, {len(buckets)} search buckets")

main()
