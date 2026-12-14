# Universe data (universe.html)

`data/universe/` is built offline and committed: the clustering needs networkit,
igraph/leidenalg and a few minutes of PageRank, and the hand-written names in
`names25.py` are tied to one run's cluster numbering, so it isn't rebuilt by
the Pages Action.

Inputs: the dump index (`tar xzf data-src/jazz-index-20261201.tgz -C /tmp/jx`)
and `data-src/band-folds-20261201.json`. Run from this folder:

1. `python load.py` → `keep.pkl`: records with their players (playing roles only;
   "Various" / no-leader records and compilation titles dropped).
2. `python graph.py` → `res_1000000000.npz`: PageRank etc. on the player graph.
3. `python prune.py 25000` → `pruned_25000.pkl`: the 25,000 players with the
   highest PageRank, with their tie matrix.
4. `python tree.py` → `tree25.pkl`: recursive Leiden (RBConfiguration, weight =
   shared records / sqrt(records_i × records_j), ties need 2+ shared records):
   worlds ("galaxies", resolution 0.3), then clusters, sub-clusters and
   systems inside each (resolution 1.0); small groups folded into neighbours.
5. `python build_deep.py` → `deep/raw.json` (names from `names25.py`; levels
   below clusters are named on the page after their most connected player, "Outer X" and "Inner X").
6. `node layout_deep.js` → `deep/core.json`: nested force-packed circles;
   copy it to `data/universe/core.json`.
6b. `CORE=../../data/universe/core.json python fold_bands.py`: folds stars that are
   a player's own band ("The Bill Evans Trio") into that player, in `keep.pkl` and
   `core.json`, without re-clustering. Same name rule as `build_player_shards.py`
   (the player must be on the band's records).
7. `python crates.py` → `data/universe/crates.json`: up to 12 records per group,
   scored by group members on the record × √(their share of the lineup) ×
   log(2 + reissues); big lineups, compilation-like titles and records from
   long after the group's years are skipped.
8. `CORE=../../data/universe/core.json python depth.py`: adds to each player how
   far from home their bandmates (2+ shared records) are: same inner system,
   outer system, cluster, galaxy, elsewhere (+ the top other galaxies).
9. `python con.py` → `data/universe/con/<index % 128>.json`: for each player and
   each scene they're tied to, up to 10 records with them and players from that
   scene, sorted by reissues (the page's Deep cuts ↔ Ken Burns slider picks 3).

Scripts read `/tmp/jx/` for the extracted index.
