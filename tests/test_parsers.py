"""Offline tests for the scraper's parsers (no network)."""
import sys
from pathlib import Path

from bs4 import BeautifulSoup

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scraper"))

from newyorker import leaders, parse_entry, parse_list  # noqa: E402
from normalize import instrument_family, name_key, split_instruments  # noqa: E402
from wikipedia import looks_like_album, parse_credit, parse_personnel, title_similarity  # noqa: E402

FIX = Path(__file__).parent / "fixtures"


def li(html):
    return BeautifulSoup(f"<ul><li>{html}</li></ul>", "html.parser").find("li")


# --- New Yorker list ----------------------------------------------------------

def test_plain_entry():
    e = parse_entry("Miles Davis, “Kind of Blue” (Columbia, 1959).")
    assert (e["artist"], e["title"], e["label"], e["year"]) == ("Miles Davis", "Kind of Blue", "Columbia", 1959)


def test_reissue_uses_recording_years():
    e = parse_entry("Fats Waller, “Handful of Keys” (Proper, 2004; tracks recorded 1922-43).")
    assert e["release_year"] == 2004 and e["year"] == 1922 and e["year_to"] == 1943


def test_em_dash_entry():
    e = parse_entry("Duke Ellington, “The OKeh Ellington” (Sony, 1991—tracks recorded 1927-31).")
    assert e["year"] == 1927 and e["notes"]


def test_missing_closing_quote():
    e = parse_entry("Charles Mingus, “Mingus at the Bohemia (Debut, 1955).")
    assert e["title"] == "Mingus at the Bohemia"


def test_two_volume_entry():
    e = parse_entry(
        "Bud Powell, “The Amazing Bud Powell, Vol. 1” (Blue Note, 2001; tracks recorded 1949-1951), "
        "Vol. 2 (Blue Note, 2001; tracks recorded 1953)."
    )
    assert e["extra_titles"] == ["The Amazing Bud Powell, Vol. 2"]


def test_year_from_title_when_no_recording_note():
    e = parse_entry("Duke Ellington, “Ellington at Newport 1956” (Columbia, 1999).")
    assert e["year"] == 1956 and e["release_year"] == 1999


def test_parse_list_reports_unparsed():
    html = "<p>Intro text.</p><p>A, “B” (C, 1960).</p><p>Broken, “Thing” (Label 19xx, 1960 1961</p>"
    albums, failures = parse_list(html)
    assert len(albums) == 1 and len(failures) == 1


def test_leaders():
    assert leaders("Charlie Haden and Hank Jones") == ["Charlie Haden", "Hank Jones"]
    assert leaders("Joshua Redman Quartet") == ["Joshua Redman"]
    assert leaders("The Bill Charlap Trio") == ["Bill Charlap"]
    assert leaders("Modern Jazz Quartet") == []
    assert leaders("Art Blakey and the Jazz Messengers") == ["Art Blakey"]


# --- Names and instruments ----------------------------------------------------

def test_name_variants_share_a_key():
    assert name_key("'Philly' Joe Jones") == name_key("Philly Joe Jones")
    assert name_key("Julian \"Cannonball\" Adderley") != ""
    assert name_key("J. J. Johnson") == name_key("JJ Johnson")
    assert name_key("Charles Mingus Jr.") == name_key("Charles Mingus")
    assert name_key("João Gilberto") == "joao gilberto"


def test_instrument_families():
    assert instrument_family("tenor saxophone") == "Saxophone"
    assert instrument_family("bass clarinet") == "Clarinet"
    assert instrument_family("double bass") == "Bass"
    assert instrument_family("flugelhorn") == "Trumpet"
    assert instrument_family("vibraphone") == "Vibes"
    assert instrument_family("drums") == "Drums"


def test_split_instruments_drops_track_notes():
    assert split_instruments("tenor saxophone, flute (tracks 1–3) and piano") == ["tenor saxophone", "flute", "piano"]


# --- Wikipedia personnel --------------------------------------------------------

def test_credit_with_dash_and_link():
    [c] = parse_credit(li('<a href="/wiki/John_Coltrane" title="John Coltrane">John Coltrane</a> – '
                          '<a href="/wiki/Tenor_saxophone">tenor saxophone</a>'))
    assert c == {"name": "John Coltrane", "wiki": "John Coltrane", "instruments": ["tenor saxophone"]}


def test_credit_nickname_link_text():
    [c] = parse_credit(li('<a href="/wiki/Cannonball_Adderley">Julian "Cannonball" Adderley</a> – alto saxophone '
                          '<small>except on "Blue in Green"</small>'))
    assert c["wiki"] == "Cannonball Adderley" and c["instruments"] == ["alto saxophone"]


def test_big_band_section_form():
    cs = parse_credit(li("Trumpets: Cootie Williams, Rex Stewart, Wallace Jones"))
    assert [c["name"] for c in cs] == ["Cootie Williams", "Rex Stewart", "Wallace Jones"]
    assert cs[0]["instruments"] == ["trumpet"]


def test_production_credit_dropped():
    assert parse_credit(li("Teo Macero – producer")) == []
    assert parse_credit(li("Tracks 1–4:")) == []


def test_kind_of_blue_fixture():
    credits, status = parse_personnel((FIX / "kind_of_blue_personnel.html").read_text())
    names = {c["name"] for c in credits}
    assert status == "ok"
    assert {"Miles Davis", "John Coltrane", "Bill Evans", "Paul Chambers", "Jimmy Cobb"} <= names
    assert "Billboard" not in names  # next section is not personnel
    assert not any("produc" in " ".join(c["instruments"]) for c in credits)


def test_production_subsection_skipped():
    html = """<div class="mw-parser-output">
      <div class="mw-heading mw-heading2"><h2 id="Personnel">Personnel</h2></div>
      <div class="mw-heading mw-heading3"><h3>Musicians</h3></div>
      <ul><li>Sonny Rollins – tenor saxophone</li></ul>
      <div class="mw-heading mw-heading3"><h3>Production</h3></div>
      <ul><li>Bob Weinstock – supervisor</li><li>Rudy Van Gelder – engineer</li></ul>
      <div class="mw-heading mw-heading2"><h2>References</h2></div></div>"""
    credits, status = parse_personnel(html)
    assert [c["name"] for c in credits] == ["Sonny Rollins"]


def test_no_personnel_section():
    assert parse_personnel('<div class="mw-parser-output"><p>Hi</p></div>') == ([], "no personnel section")


def test_album_page_checks():
    album = '<table class="infobox"><tr><td>Studio album by Miles Davis</td></tr><tr><td>Released 1959</td></tr></table><p>x</p>'
    other = '<table class="infobox"><tr><td>Studio album by LaVern Baker</td></tr></table><p>x</p>'
    entry = {"artist": "Miles Davis"}
    assert looks_like_album({"title": "Kind of Blue", "text": album}, entry, ["Miles Davis"])[0]
    assert not looks_like_album({"title": "X", "text": other}, entry, ["Miles Davis"])[0]
    assert not looks_like_album({"title": "Miles Davis", "text": album}, entry, ["Miles Davis"])[0]


def test_title_similarity():
    assert title_similarity("Bags’ Groove", "Bags' Groove") == 1.0
    assert title_similarity("Kind of Blue", "Kind of Blue (album)") == 1.0
    assert title_similarity("King Oliver's Creole Jazz Band: The Complete Set", "Jazz") < 0.6


# --- Discogs fallback -----------------------------------------------------------

def test_discogs_credits():
    from discogs import credits_from_release
    rel = {"extraartists": [
        {"name": "Charlie Parker", "role": "Alto Saxophone", "id": 1},
        {"name": "Teddy Reig", "role": "Producer", "id": 3},
        {"name": "Bill Evans (2)", "role": "Saxophone [Tenor]", "id": 4},
        {"name": "Rudy Van Gelder", "role": "Engineer [Recording], Remastered By", "id": 5},
    ]}
    cs = credits_from_release(rel)
    assert [c["name"] for c in cs] == ["Charlie Parker", "Bill Evans"]
    assert cs[1]["instruments"] == ["tenor saxophone"] and cs[1]["namesake"]
    assert not cs[0]["namesake"]


def test_several_names_one_instrument():
    cs = parse_credit(li('<a href="/wiki/Chris_Griffin">Chris Griffin</a>, <a href="/wiki/Ziggy_Elman">Ziggy Elman</a>, '
                         '<a href="/wiki/Harry_James">Harry James</a> – trumpet'))
    assert [c["name"] for c in cs] == ["Chris Griffin", "Ziggy Elman", "Harry James"]
    assert cs[2]["wiki"] == "Harry James"


def test_prose_is_not_a_person():
    from normalize import looks_like_person
    assert not looks_like_person("Arrangements are by Duke Ellington")
    assert looks_like_person('Eddie "Lockjaw" Davis')
    assert looks_like_person("Machito")
    assert looks_like_person("Tony de la Rosa")
