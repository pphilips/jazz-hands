# Jazz Hands

Who played with whom on The New Yorker's
[100 Essential Jazz Albums](https://www.newyorker.com/magazine/2008/05/19/100-essential-jazz-albums)
(David Remnick and Richard Brody, 2008).

A force-directed graph of the musicians on those records. Two players are
linked when they share an album. Dots are colored by instrument family, and
leaders are ringed and sized by how many list albums they led. Musicians drift
along a timeline by the median year of their albums, over bands for each era.
The dark shelf at the bottom holds every album cover; tap one (or press Play)
to light up its lineup.

## Run it

It's a static page with no build step. Serve the repo root:

```sh
python3 -m http.server
# open http://localhost:8000
```

GitHub Pages serves the same files from the repo root.

## Data

- `data/albums.json` holds the 100 albums with personnel (94 have a lineup), source and cover.
- `data/musicians.json` holds 1,126 musicians with instruments, albums and leader counts.
- `data/failures.json` logs everything the scraper couldn't match, so nothing is dropped silently.
- Covers are not stored in the repo. The Pages build (`scraper/resolve_covers.py`) links each record to its Cover Art Archive image via MusicBrainz; the page looks up the rest (MusicBrainz, then Deezer).

Box sets with more than 30 players are kept in the data and on the shelf,
but left out of the graph.

## Scraper

Python 3 with `requests` and `beautifulsoup4`.

```sh
pip install requests beautifulsoup4
DISCOGS_TOKEN=... python3 scraper/build.py
python3 -m pytest tests
```

1. `scraper/newyorker.py` parses the list (artist, title, first recording year).
2. `scraper/wikipedia.py` finds each album's Wikipedia page and parses its
   Personnel section.
3. `scraper/discogs.py` fills in from Discogs release credits. Wikipedia wins
   where both exist.
4. `scraper/normalize.py` handles name variants and instrument families.
5. `scraper/overrides.json` pins a few page matches by hand. Each one carries a
   note saying why.

Wikipedia responses are cached in `.cache/` (not committed).
`--wiki-cache-only` rebuilds from that cache without new requests. See
`python3 scraper/build.py --help` for the other flags.

## Analytics

The site counts page views with [GoatCounter](https://www.goatcounter.com/), a privacy-friendly service that sets no cookies and collects no personal data. Stats are at jazzhands.goatcounter.com.
