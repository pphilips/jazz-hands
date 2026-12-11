"""Write a human-readable data report from data/*.json: python scraper/report.py OUT.md"""
import collections
import json
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
a = json.loads((DATA / "albums.json").read_text())
albums, built = a["albums"], a["built"]
f = json.loads((DATA / "failures.json").read_text())["failures"]
m = json.loads((DATA / "musicians.json").read_text())["musicians"]
overrides = json.loads((Path(__file__).parent / "overrides.json").read_text())
src = collections.Counter(x["source"] for x in albums)
L = ["# Jazz Hands: data report\n",
     f"Built {built}. {sum(1 for x in albums if x['personnel'])}/100 albums have personnel: "
     f"{src['wikipedia']} from Wikipedia, {src['discogs']} from Discogs. {len(m)} musicians.\n",
     "Wikipedia wins where both sources have personnel.\n", "## Albums with no personnel\n"]
for x in albums:
    if not x["personnel"]:
        rs = [e["reason"] for e in f if e.get("rank") == x["rank"] and e["stage"] in ("wikipedia", "discogs", "personnel")]
        L.append(f"- #{x['rank']} {x['artist']}, *{x['title']}*: " + "; ".join(dict.fromkeys(rs)))
L.append("\n## Guesses to check\n")
for k, note in overrides.get("_notes", {}).items():
    L.append(f"- Override #{k}: {note}")
L.append("- Year shown is the first recording year: from \"tracks recorded\" in the article, else a year in the title, else the release year.")
for e in f:
    if e["stage"] == "review" and ("fuzzy" in e["reason"] or "leader" in e["reason"]):
        L.append(f"- {e['album']}: {e['reason']}" + (f" → {', '.join(e.get('pages', []))}" if e.get("pages") else ""))
L.append("- Name matching: the Wikipedia article a name links to (after redirects) is its identity. A Discogs artist id joins a "
         "Wikipedia musician only when the normalised name matches exactly one and their instruments overlap; otherwise it stays separate.")
names = [e for e in f if e["stage"] == "names"]
L.append(f"\n## Name issues ({len(names)})\n")
for e in names:
    L.append(f"- {e['name']}: {e['reason']}" + (f" ({', '.join(e['candidates'])})" if e.get("candidates") else ""))
L.append("\nMachine-readable log: `data/failures.json`.")
Path(sys.argv[1]).write_text("\n".join(L) + "\n")
