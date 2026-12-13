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

