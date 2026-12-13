"""List the artists in the jazz index that Discogs knows as groups (an artist
entry with members), so lineage can keep mentors and protégés to people.

Usage: python discogs_groups.py ARTISTS_XML_GZ PLAYERS_JSON OUT_JSON
"""
import gzip, json, sys
from lxml import etree

def main():
    src, players_path, out = sys.argv[1:4]
    players = json.load(open(players_path))
    groups = []
    for _, el in etree.iterparse(gzip.open(src), tag="artist"):
        gid = el.findtext("id")
        if gid in players and el.find("members") is not None:
            groups.append(int(gid))
        el.clear()
        while el.getprevious() is not None:
            del el.getparent()[0]
    json.dump(sorted(groups), open(out, "w"), separators=(",", ":"))
    print(f"{len(groups)} groups")

main()
