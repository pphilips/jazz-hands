#!/usr/bin/env python3
"""Parallel version of dump_index.py.

zcat decompresses in its own process; the main process cuts the stream into
~32 MB blocks on </release> boundaries; a pool of workers drops non-jazz
releases with a cheap substring test and parses the rest with lxml. The main
process merges results in dump order (so master/main-release dedupe matches
the single-core version) and writes the same outputs:

  records.json   {rid: [title, year, master_id, [leader ids], [styles], [genres]]}
  players.json   {pid: name}
  versions.json  {master_id: number of releases (pressings/reissues)}, a free popularity proxy
  edges.tsv      pid \t rid \t L|S \t role     (L = leader, S = sideman)

usage: dump_index_par.py releases.xml.gz OUT_DIR [workers]
"""
import json, os, subprocess, sys, time
from multiprocessing import Pool
from lxml import etree

SKIP_ROLES = ("mastered", "mixed", "engineer", "design", "photograph", "liner notes",
              "artwork", "lacquer", "producer", "executive", "art direction", "layout",
              "recorded by", "remaster", "a&r", "management", "copyright", "lithography",
              # songwriters and publishing, which otherwise swamp the graph (Ellington, Porter...)
              "written", "composed", "lyrics", "music by", "words by", "songwriter", "compiled",
              "photography", "coordinator", "supervis", "translat", "publish", "notes", "cover",
              "technician", "edited by", "booking", "authoring", "programmed by", "sleeve")
# Various, Unknown Artist, Traditional, No Artist, Anonymous
SKIP_IDS = {"194", "355", "151641", "118760", "967691"}
JAZZ = b"<genre>Jazz</genre>"
END = b"</release>"
BLOCK = 32 << 20


def text(el, tag):
    c = el.find(tag)
    return c.text if c is not None and c.text else ""


def credits(container):
    if container is None:
        return
    for a in container.findall("artist"):
        aid = text(a, "id")
        if aid and aid not in SKIP_IDS:
            yield int(aid), text(a, "name"), text(a, "role")


def parse_block(block):
    """Return (n_releases, [jazz release tuples]) for one block of whole releases."""
    n = block.count(END)
    out = []
    if JAZZ not in block:
        return n, out
    for piece in block.split(END):
        if JAZZ not in piece:
            continue
        start = piece.find(b"<release ")
        el = etree.fromstring(piece[start:] + END)
        if not any(g.text == "Jazz" for g in el.iterfind("genres/genre")):
            continue
        rid = int(el.get("id"))
        m = el.find("master_id")
        mid = int(m.text) if m is not None and m.text else None
        main_rel = m is not None and m.get("is_main_release") == "true"
        names, leaders, ed = {}, [], []
        for pid, name, _ in credits(el.find("artists")):
            leaders.append(pid); names[pid] = name; ed.append((pid, "L", ""))
        side = {}
        for pid, name, role in credits(el.find("extraartists")):
            side.setdefault(pid, (name, role))
        for tr in el.iterfind("tracklist/track"):
            for pid, name, role in credits(tr.find("extraartists")):
                side.setdefault(pid, (name, role))
        for pid, (name, role) in side.items():
            if pid in leaders or any(s in role.lower() for s in SKIP_ROLES):
                continue
            names[pid] = name; ed.append((pid, "S", role))
        styles = [x.text for x in el.iterfind("styles/style")]
        genres = [x.text for x in el.iterfind("genres/genre")]
        rec = [text(el, "title"), (text(el, "released") or "")[:4], mid, leaders, styles, genres]
        out.append((rid, mid, main_rel, rec, ed, names))
    return n, out


def blocks(src):
    p = subprocess.Popen(["zcat", src], stdout=subprocess.PIPE, bufsize=1 << 20)
    buf = b""
    while True:
        chunk = p.stdout.read(BLOCK)
        if not chunk:
            break
        buf += chunk
        cut = buf.rfind(END)
        if cut < 0:
            continue
        cut += len(END)
        yield buf[:cut]
        buf = buf[cut:]
    if buf.strip():
        yield buf
    p.wait()


def main(src, out_dir, workers):
    os.makedirs(out_dir, exist_ok=True)
    records, players, rec_edges, seen_master, versions = {}, {}, {}, {}, {}
    n = 0
    t0 = time.time()
    with Pool(workers) as pool:
        for i, (cnt, rels) in enumerate(pool.imap(parse_block, blocks(src), chunksize=1)):
            n += cnt
            for rid, mid, main_rel, rec, ed, names in rels:
                if mid:
                    versions[mid] = versions.get(mid, 0) + 1
                    if mid in seen_master:
                        if not main_rel:
                            continue
                        old = seen_master[mid]  # main release replaces an earlier-kept reissue
                        records.pop(old, None); rec_edges.pop(old, None)
                    seen_master[mid] = rid
                records[rid] = rec
                rec_edges[rid] = ed
                players.update(names)
            if i % 40 == 0:
                print(f"{n:,} scanned, {len(records):,} jazz kept, {time.time()-t0:.0f}s",
                      file=sys.stderr, flush=True)
    with open(os.path.join(out_dir, "edges.tsv"), "w") as f:
        for rid, ed in rec_edges.items():
            for pid, kind, role in ed:
                f.write(f"{pid}\t{rid}\t{kind}\t{role}\n")
    json.dump(records, open(os.path.join(out_dir, "records.json"), "w"))
    json.dump(players, open(os.path.join(out_dir, "players.json"), "w"))
    json.dump(versions, open(os.path.join(out_dir, "versions.json"), "w"))
    print(json.dumps({"scanned": n, "jazz_kept": len(records), "players": len(players),
                      "seconds": round(time.time() - t0, 1)}))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 3)
