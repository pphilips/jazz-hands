"""Spotify album matching (scraper/resolve_spotify.py): strict, so a wrong
album never replaces the search link."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scraper"))

import resolve_spotify as rs  # noqa: E402


def alb(i, name, artist, kind="album"):
    return {"id": i, "name": name, "artists": [{"name": artist}], "album_type": kind}


def test_prefers_album_over_compilation():
    items = [alb("comp", "Kind of Blue (Legacy Edition)", "Miles Davis", "compilation"), alb("lp", "Kind Of Blue", "Miles Davis")]
    assert rs.pick(items, "Miles Davis", "Kind Of Blue") == "lp"


def test_needs_artist_and_title():
    items = [alb("x", "Blue", "Joni Mitchell")]
    assert rs.pick(items, "Miles Davis", "Blue") == ""
    assert rs.pick(items, "Joni Mitchell", "Kind of Blue") == ""
    assert rs.pick(items, "Joni Mitchell", "Blue") == "x"


def test_title_folding():
    assert rs.same_title("Saxophone Colossus (Rudy Van Gelder Remaster)", "Saxophone Colossus")
    assert rs.same_title("Mingus Ah Um", "Mingus Ah Um - Legacy Edition")
    assert rs.same_title("The Shape of Jazz to Come", "Shape Of Jazz To Come")
    assert not rs.same_title("Blue Train", "Blue")
    assert not rs.same_title("Blue", "Blue Train")


def test_skips_various_artists():
    assert rs.find(None, "Various", "Jazz Omnibus") == ""
