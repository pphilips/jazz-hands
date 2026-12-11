"""Find bands named after one of their own members ("Pat Metheny Group",
"Mary Halvorson Trio", "Art Blakey & The Jazz Messengers") so their records can
be counted as that member's.

Usage: python band_folds.py ARTISTS_XML_GZ PLAYERS_JSON OUT_JSON
ARTISTS_XML_GZ is the Discogs monthly artists dump; PLAYERS_JSON is the index's
pid -> name map. Writes {band_id: member_id}. A band folds only when Discogs
lists the member in the band AND the band's name starts with the member's name,
so "Mingus Big Band" (a repertory band without Charles Mingus) stays separate.
Duos and co-led names ("X & Y", "X With Y", "X Meets Y") are left alone.
"""
import gzip, json, re, sys, unicodedata
from lxml import etree

def norm(s):
    s = re.sub(r"\s*\(\d+\)$", "", s or "")
    s = re.sub(r"\s[-\u2013\u2014]\s", " / ", s)  # "X – Y Duo" is co-led
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9&+/ ]+", " ", s)).strip()

CO_LED = re.compile(r"(&|\band\b|\+|/|\bwith\b|\bmeets\b|\bvs\b|\bfeat)(?!\s*(his|her|the)\b)")

def main():
    src, players_path, out = sys.argv[1:4]
    players = json.load(open(players_path))
    folds = {}
    for _, el in etree.iterparse(gzip.open(src), tag="artist"):
        gid = el.findtext("id")
        mem = el.find("members") if gid in players else None
        if mem is not None:
            gname = norm(players[gid])
            best = None
            for m in mem.findall("name"):
                mid = m.get("id")
                if not mid or mid not in players or mid == gid:
                    continue
                mname = norm(players[mid])
                if len(mname) < 4 or not gname.startswith(mname + " "):
                    continue
                rest = gname[len(mname):].strip()
                rest = re.sub(r"^s\b", "", rest).strip()  # "X's Band"
                if CO_LED.search(rest):
                    continue
                if not best or len(mname) > best[1]:
                    best = (mid, len(mname))
            if best:
                folds[gid] = best[0]
        el.clear()
        while el.getprevious() is not None:
            del el.getparent()[0]
    json.dump(folds, open(out, "w"), separators=(",", ":"))
    print(len(folds), "bands fold into a member")

if __name__ == "__main__":
    main()
