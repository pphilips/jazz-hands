# Seed lists for album.html

The record browser's start screen offers these lists as crates to start digging from.

- `index.json`: `[{"id", "name", "count"}]`, in the order the picker shows them.
- `<id>.json`: `{"id", "name", "source", "blurb", "albums": [[rid, pid, "Artist", "Title", year, cover], ...]}`
  - `rid`: the record's id in the dump index (a Discogs release id).
  - `pid`: a player whose per-player file (`data/dump/p/<pid % 8192>.json`) holds that record.
  - `cover` (optional): an image path or URL; otherwise the page looks the cover up.
  - List order is the source's order; the page shuffles it. Unmatched entries are left out.
