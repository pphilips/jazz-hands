# Jazz Hands

**Album discovery. Without the bullshit.**

**▶ Try it: https://pphilips.github.io/jazz-hands/**

Pick a jazz record you love, or grab one from a list, then see the other times
those players recorded together. Or fly through a 3D map of 25,000 players,
grouped by who records with whom. How it's made, and how to say thanks:
[About](https://pphilips.github.io/jazz-hands/about.html).

![The Universe view: galaxies of jazz players with the records that define each](docs/universe.jpg)

## How it started

Jazz Hands began as a D3 data-visualization exercise: a force graph of who
played with whom on The New Yorker's
[100 Essential Jazz Albums](https://www.newyorker.com/magazine/2008/05/19/100-essential-jazz-albums).
That graph is still here (`newyorker.html`). Somewhere along the way it turned
into a tool for finding records. The graphs are a fun and dorky way to get
there, but the point is the next album you'll love.

## What's on the site

![The Records start screen: search, Surprise me, and crates to dig from](docs/records.jpg)

**Records** (`index.html`, the home page). You hold one record at a time:
cover, lineup, and links to play it. Below it, *Where the band went* shows
records under other leaders with players from this one, then more from the
same leader. The *Deep cuts ↔ Ken Burns* slider sets whether the next
records lean obscure or canonical (by how often they've been reissued). Search
finds any album or player. Each step is kept in a "Your dig" trail.

The start screen offers shuffled crates to dig from:

- The New Yorker's 100 Essential Jazz Albums (2008)
- Nate Chinen, *Playing Changes*
- Jazz Critics Poll (NPR)
- KMHD Portland, WWOZ New Orleans, KCCK Iowa, JAZZ.FM91 Toronto, KUVO Denver

**Universe** (`universe.html`). About 25,000 of the most connected players as a
3D map, grouped by who records with whom: galaxies, clusters and systems, down
to individual stars (height = when they started). Each group's card shows the
records that define the groups inside it; tap a player for their
constellation, the clusters they reach and the records they made there. Search
finds anyone on record: players outside the 25,000 open as visiting stars
beside their bandmates. Data in `data/universe/`, built offline
(`scraper/universe/README.md`). `artist.html`, the old bandmate graph, now
forwards to a player's constellation.

**About** (`about.html`). Methods, sources, and where to report a mistake.

**The original graph** (`newyorker.html`). Who played with whom on the New
Yorker 100, as a force-directed timeline. This is where the project started.

**About** (`about.html`). How the site works in plain language (data, crates,
clustering, covers), where to report mistakes, and a nudge to donate to KMHD.
Linked from the Records footers and the Universe headline and cards.

`album.html` just redirects to the home page so old links keep working.

## Where the data comes from

- **Records and credits:** the [Discogs monthly data dumps](https://data.discogs.com/)
  (CC0). `scraper/dump_index_par.py` cuts the releases dump down to jazz and
  writes a compact index, committed as `data-src/jazz-index-YYYYMMDD.tgz`.
  The Pages Action unpacks it and runs `scraper/build_player_shards.py` to
  write ~8,000 small per-player files (`data/dump/`, about 600 MB, not
  committed).
- **Bands named after a member** ("Art Blakey & The Jazz Messengers") are
  folded into that member by `scraper/band_folds.py`, from the Discogs
  artists dump (`data-src/band-folds-*.json`).
- **Seed crates:** `scraper/seeds/*.tsv` hold the source lists;
  `scraper/seed_lists.py` matches them to Discogs records and writes
  `data/seeds/`. See [`data/seeds/README.md`](data/seeds/README.md).
- **Covers** are linked, never committed or rehosted. During the Pages build,
  `scraper/resolve_covers.py` points each record at a Deezer or Cover Art
  Archive image (found via MusicBrainz) and caches the results between
  builds. Records it can't place are looked up by the page.
- **Spotify buttons** ask MusicBrainz for the album's Spotify link when a
  record opens, and fall back to a Spotify search.
- **New Yorker 100 personnel** (`data/albums.json`, `data/musicians.json`)
  came from Wikipedia Personnel sections, with Discogs release credits where
  Wikipedia had none (`scraper/build.py`). Anything that couldn't be matched
  is logged in `data/failures.json`.

## Run it locally

The pages are static. Serve the repo root:

```sh
python3 -m http.server
# open http://localhost:8000
```

Records and the Universe's visiting stars need the per-player files. Build them once
from the committed index:

```sh
mkdir -p /tmp/index
tar xzf data-src/jazz-index-20261201.tgz -C /tmp/index
python3 scraper/build_player_shards.py /tmp/index data/dump data-src/band-folds-20261201.json
```

Optionally prefill covers (otherwise the page looks them up):

```sh
pip install requests
python3 scraper/resolve_covers.py data data/dump .covers-cache/covers.json
```

Tests:

```sh
pip install requests beautifulsoup4 pytest
python3 -m pytest tests
```

### Refreshing the data

1. Download a new `releases.xml.gz` (and `artists.xml.gz`) from the Discogs dumps.
2. `python3 scraper/dump_index_par.py releases.xml.gz OUT_DIR`, then tar
   `OUT_DIR` into `data-src/jazz-index-YYYYMMDD.tgz`.
3. `python3 scraper/band_folds.py artists.xml.gz OUT_DIR/players.json data-src/band-folds-YYYYMMDD.json`
4. Re-run `scraper/seed_lists.py` against the new index and shards.
5. Update the file names in `.github/workflows/pages.yml`.

## Deploy

Every push to `master` runs `.github/workflows/pages.yml`, which builds the
player files and covers and deploys to GitHub Pages (source: GitHub Actions).

## Layout

```
index.html        Records mode (home)
universe.html     Universe mode (3D map of players)
artist.html       Forwards old Players links to the Universe
newyorker.html    The original New Yorker 100 graph
about.html        How it's made
assets/           JS, CSS, icons, vendored D3 v7
data/             New Yorker 100 data, seed crates (data/dump/ is built, not committed)
data-src/         Discogs dump index and band folds
scraper/          Python build scripts
tests/            Parser tests
docs/             README screenshots (not deployed)
```

## Analytics

Page views are counted with [GoatCounter](https://www.goatcounter.com/),
which sets no cookies and collects no personal data.

## Spotted a mistake?

Credits come straight from Discogs, so a wrong lineup is usually best fixed
there (it reaches this site at the next monthly dump). For anything else,
[open an issue](https://github.com/pphilips/jazz-hands/issues).

## License

The code is [MIT](LICENSE). The record and credit data is derived from the
Discogs monthly data dumps, which are released under
[CC0](https://creativecommons.org/publicdomain/zero/1.0/). No cover images are
stored in this repository or rehosted by the site: pages link to images served
by Deezer and the Cover Art Archive, which stay under their owners' terms. The
vendored D3 and three.js keep their own licenses (`assets/vendor/`).

## Credits

[Data provided by Discogs](https://www.discogs.com/). This site is not
affiliated with, sponsored or endorsed by Discogs. Album links via
[MusicBrainz](https://musicbrainz.org/); covers from the
[Cover Art Archive](https://coverartarchive.org/) and Deezer. Graphs drawn with
[D3](https://d3js.org/). The original list is David Remnick and Richard Brody's
[100 Essential Jazz Albums](https://www.newyorker.com/magazine/2008/05/19/100-essential-jazz-albums)
(The New Yorker, 2008).
