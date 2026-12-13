"""Pruned family trees for lineage-tree.html, from the lineage shards.

Every ride on the lift ends at a well-known name (the same rule as
assets/lineage.js). For each such end with enough riders, write the family
tree under it: everyone whose line runs through it, pruned to the best-known
players (and whoever connects them), at most MAX_KIDS branches per fork.

Usage: python build_lineage_trees.py LIN_DIR   (writes LIN_DIR/tree/<pid>.json)
"""
import collections, json, sys
from pathlib import Path

TARGET, MAX_KIDS, MIN_RIDERS = 420, 14, 15


def main():
    lin = Path(sys.argv[1])
    meta = json.loads((lin / "meta.json").read_text())
    P = {}
    for i in range(meta["shards"]):
        for k, v in json.loads((lin / f"{i}.json").read_text())["players"].items():
            P[int(k)] = v
    kids = {p: [k[0] for k in v["k"] if k[0] in P] for p, v in P.items()}

    def ride_end(p):
        line, seen = [p], {p}
        while P[line[-1]]["m"] and len(line) < 30:
            q = P[line[-1]]["m"][0][0]
            if q in seen or q not in P:
                break
            seen.add(q); line.append(q)
        cut = next((i for i, q in enumerate(line) if i > 0 and P[q]["f"] < 600 and (P[q]["d"] or 9999) < 1940), None)
        if cut:
            line = line[:cut]
        while len(line) > 2 and P[line[-1]]["f"] < 700:
            line.pop()
        return line[-1] if len(line) > 1 else None

    riders = collections.Counter(e for p in P if P[p]["m"] for e in [ride_end(p)] if e)
    out = lin / "tree"
    out.mkdir(exist_ok=True)
    roots = [r for r, n in riders.items() if n >= MIN_RIDERS]
    for root in roots:
        par, sub, st = {}, [root], [root]
        while st:
            q = st.pop()
            for c in kids.get(q, []):
                if c not in par and c != root:
                    par[c] = q; sub.append(c); st.append(c)
        # Highest fame bar that still leaves a tree of about TARGET players.
        fames = sorted((P[p]["f"] for p in sub), reverse=True)
        bar = fames[min(len(fames), TARGET) - 1] if fames else 0
        keep = {root}
        for p in sub:
            if P[p]["f"] >= bar:
                q = p
                while q not in keep:
                    keep.add(q); q = par[q]
        # At most MAX_KIDS branches per fork, the best known (counting what grows from them).
        weight = collections.Counter()
        def total(p):
            if p not in weight:
                weight[p] = P[p]["f"] + sum(total(c) for c in kids.get(p, []) if c in keep and par.get(c) == p)
            return weight[p]
        sys.setrecursionlimit(10000)
        total(root)
        final, st = {root}, [root]
        while st:
            q = st.pop()
            cs = sorted((c for c in kids.get(q, []) if c in keep and par.get(c) == q), key=lambda c: -weight[c])[:MAX_KIDS]
            final.update(cs); st.extend(cs)
        nodes = []
        for p in final:
            v = P[p]
            m = v["m"][0] if p != root and v["m"] else None
            nodes.append([p, v["n"], v["d"], v["f"], par.get(p, 0) if p != root else 0] + (m[2:6] if m else []))
        (out / f"{root}.json").write_text(json.dumps({"root": root, "riders": riders[root], "nodes": nodes}, separators=(",", ":"), ensure_ascii=False))
    # Quiz decoys: well-known bandleaders who brought several players up.
    leaders = sorted(([p, v["n"], v["d"]] for p, v in P.items() if v["f"] >= 1200 and len(v["k"]) >= 4 and v["d"]), key=lambda x: x[2])
    (lin / "leaders.json").write_text(json.dumps(leaders, separators=(",", ":"), ensure_ascii=False))
    (out / "index.json").write_text(json.dumps(sorted(([r, P[r]["n"], riders[r]] for r in roots), key=lambda x: -x[2]), ensure_ascii=False))
    print(f"{len(roots)} trees")


main()
