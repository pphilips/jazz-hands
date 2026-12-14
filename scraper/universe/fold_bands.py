"""Fold stars that are a player's own band ("The Bill Evans Trio") into that player,
without re-clustering (which would renumber the hand-named groups in names25.py).

Run after layout (step 6) and before crates/depth/con (steps 7-9), from the folder
holding keep.pkl:  CORE=../../data/universe/core.json python fold_bands.py
- keep.pkl: the band's credits become the player's (the original is kept as keep.unfolded.pkl)
- core.json: the band's star is removed and node indices are remapped
  (cluster "top" lists, links, each node's mix partner); group sizes drop by one.
Same name rule as scraper/build_player_shards.py."""
import json, os, pickle, re, collections, shutil
CORE = os.environ.get('CORE', 'deep/core.json')
BAND = re.compile(r"^(?:the\s+)?(.*?)(?:'s)?\s*(?:&|and|with)?\s*(?:his|her|the)?\s*(?:new\s+|original\s+|modern\s+|all[- ]star\s+)?"
                  r"(quintet|quartet|trio|sextet|septet|octet|nonet|tentet|all[- ]?stars|orchestra|big band|band|group|ensemble|combo|jazz messengers|messengers|orch\.?)$", re.I)
bare = lambda s: re.sub(r"\s*\(\d+\)$", "", s).strip()
core = json.load(open(CORE)); nodes = core['nodes']
if not os.path.exists('keep.unfolded.pkl'): shutil.copy('keep.pkl', 'keep.unfolded.pkl')
keep = pickle.load(open('keep.unfolded.pkl', 'rb'))
by = collections.defaultdict(list)
for i, n in enumerate(nodes):
    by[bare(n[1]).lower()].append(i)
# A band folds into the same-named player who is on its records (James Taylor the
# singer is not on The James Taylor Quartet's), the one on most of them if two are.
cand = {}
for i, n in enumerate(nodes):
    m = BAND.match(bare(n[1]))
    c = [j for j in by.get(m.group(1).strip().lower(), []) if j != i] if m and m.group(1) else []
    if c: cand[nodes[i][0]] = {nodes[j][0]: j for j in c}
idx = {n[0]: i for i, n in enumerate(nodes)}
on = collections.Counter()
for rid, mm in keep.items():
    for b in cand.keys() & mm:
        for q in cand[b].keys() & mm: on[(b, q)] += 1
fold = {}  # band index -> player index
for b, cs in cand.items():
    best = max(cs, key=lambda q: on[(b, q)])
    if on[(b, best)]: fold[idx[b]] = cs[best]
    else: print(f"  skip {nodes[idx[b]][1]}: no namesake on its records")
for i, j in fold.items(): print(f"  {nodes[i][1]} -> {nodes[j][1]} ({nodes[i][2]} / {nodes[j][2]})")
pf = {nodes[i][0]: nodes[j][0] for i, j in fold.items()}
keep = {rid: {pf.get(p, p) for p in mm} for rid, mm in keep.items()}
pickle.dump(keep, open('keep.pkl', 'wb'))
# core.json: drop the band stars, remap indices
new = {}; out = []
for i, n in enumerate(nodes):
    if i in fold: continue
    new[i] = len(out); out.append(n)
re_ix = lambda i: new.get(fold.get(i, i))
for n in out:
    for m in n[8]:
        if len(m) > 2: m[2] = re_ix(m[2])
gone = collections.Counter()
for i in fold:
    k = nodes[i][2].split('.')
    for d in range(1, len(k) + 1): gone['.'.join(k[:d])] += 1
for c in core['clusters']:
    c['size'] -= gone.get(c['k'], 0)
    c['top'] = list(dict.fromkeys(x for x in (re_ix(t) for t in c['top']) if x is not None))
lk = collections.Counter()
for a, b, w in core['links']:
    a, b = re_ix(a), re_ix(b)
    if a is None or b is None or a == b: continue
    lk[(min(a, b), max(a, b))] += w
core['links'] = [[a, b, w] for (a, b), w in lk.items()]
core['nodes'] = out
json.dump(core, open(CORE, 'w'), separators=(',', ':'), ensure_ascii=False)
print(f"folded {len(fold)} band stars; {len(out)} nodes left")
