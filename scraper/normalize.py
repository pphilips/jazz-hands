"""Name and instrument normalisation shared by the scraper stages."""
from __future__ import annotations

import re
import unicodedata

# ---------------------------------------------------------------------------
# Names
# ---------------------------------------------------------------------------

_NICKNAME_QUOTES = re.compile(r"[\"“”'‘’]([^\"“”'‘’]+)[\"“”'‘’]")
_SUFFIX = re.compile(r",?\s+(jr|sr|ii|iii)\.?$", re.I)
_NON_ALNUM = re.compile(r"[^a-z0-9 ]+")

# Hand-kept aliases for names that normalisation alone cannot reconcile.
# Keys and values are *normalised* keys (see name_key). Extend as the
# failures log turns up new variants.
NAME_ALIASES = {
    "pops armstrong": "louis armstrong",
    "satchmo": "louis armstrong",
    "bird": "charlie parker",
    "charles parker": "charlie parker",
    "dizzy gillespie": "dizzy gillespie",
    "john birks gillespie": "dizzy gillespie",
    "philly joe": "philly joe jones",
    "joseph jones": "philly joe jones",
    "jo jones": "jo jones",
    "papa jo jones": "jo jones",
    "kenny clarke": "kenny clarke",
    "klook": "kenny clarke",
    "cannonball adderley": "cannonball adderley",
    "julian cannonball adderley": "cannonball adderley",
    "julian adderley": "cannonball adderley",
    "nat adderley": "nat adderley",
    "lockjaw davis": "eddie lockjaw davis",
    "eddie davis": "eddie lockjaw davis",
    "toots thielemans": "toots thielemans",
    "jean toots thielemans": "toots thielemans",
    "charles mingus": "charles mingus",
    "charlie mingus": "charles mingus",
    "mingus": "charles mingus",
    "thelonius monk": "thelonious monk",
    "bud powell": "bud powell",
    "earl bud powell": "bud powell",
    "red garland": "red garland",
    "william red garland": "red garland",
    "j j johnson": "jj johnson",
    "jj johnson": "jj johnson",
    "j.j. johnson": "jj johnson",
    "sonny rollins": "sonny rollins",
    "theodore sonny rollins": "sonny rollins",
    "pharaoh sanders": "pharoah sanders",
    "mcCoy tyner": "mccoy tyner",
    "roy haynes": "roy haynes",
    "sunny murray": "sunny murray",
    "edward blackwell": "ed blackwell",
}


def strip_accents(text: str) -> str:
    return "".join(
        c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c)
    )


def clean_display_name(raw: str) -> str:
    """Tidy a name for display: drop footnote marks, collapse whitespace."""
    text = re.sub(r"\[[^\]]*\]", "", raw)  # [1], [a], [citation needed]
    text = re.sub(r"\s+", " ", text).strip(" \t\n,;:–—-")
    return text


def name_key(raw: str) -> str:
    """Normalise a name into a matching key.

    "'Philly' Joe Jones" -> "philly joe jones", "Charles Mingus Jr." ->
    "charles mingus", "Jean-Luc Ponty" -> "jean luc ponty".
    """
    text = clean_display_name(raw)
    text = _NICKNAME_QUOTES.sub(r"\1", text)
    text = strip_accents(text).lower()
    text = text.replace("-", " ").replace(".", " ")
    text = _SUFFIX.sub("", text.strip())
    text = _NON_ALNUM.sub("", text)
    text = re.sub(r"\s+", " ", text).strip()
    # "j j johnson" style initials -> "jj johnson"
    text = re.sub(r"\b([a-z]) ([a-z])\b(?= )", r"\1\2", text)
    return NAME_ALIASES.get(text, text)


def slug(text: str) -> str:
    s = strip_accents(text).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "x"


# ---------------------------------------------------------------------------
# Instruments
# ---------------------------------------------------------------------------

# Ordered: first matching family wins. Each entry is (family, regex).
INSTRUMENT_FAMILIES = [
    ("Vocals", r"vocal|voice|singer|scat"),
    ("Trumpet", r"trumpet|cornet|flugelhorn|flügelhorn|pocket trumpet|mellophone"),
    ("Trombone", r"trombone|euphonium|tuba|baritone horn|french horn|horn \(french\)"),
    ("Saxophone", r"sax|saxophone|tenor|alto|baritone|soprano|c-melody|stritch|manzello|\breeds?\b|woodwinds?"),
    ("Clarinet", r"clarinet"),
    ("Flute", r"flute|piccolo|oboe|bassoon|english horn|cor anglais"),
    ("Piano & keys", r"piano|keyboard|organ|celest|harpsichord|rhodes|synthesi|electric piano|harmonium"),
    ("Vibes", r"vibraphone|vibes|vibraharp|marimba|xylophone|glockenspiel"),
    ("Guitar", r"guitar|banjo|mandolin"),
    ("Bass", r"\bbass\b|double bass|contrabass|bass guitar|electric bass|upright"),
    ("Drums", r"drum|traps"),
    ("Percussion", r"percussion|conga|bongo|timbal|cowbell|tabla|shaker|tambourine|bells|maracas|claves|guiro|güiro|cajon"),
    ("Strings", r"violin|viola|cello|harp\b|strings"),
]
_FAMILY_RX = [(fam, re.compile(rx, re.I)) for fam, rx in INSTRUMENT_FAMILIES]

# Credits that are not playing roles. Entries made only of these are dropped.
NON_PLAYING = re.compile(
    r"produc|engineer|mix|master|liner|notes|photo|design|art direction|artwork|"
    r"cover|supervis|reissue|compil|restor|remaster|transfer|a&r|executive|"
    r"recording|editor|editing|director|layout|booklet|research|discograph|"
    r"illustrat|management|coordinat|assistant",
    re.I,
)
# Credits that still count as taking part musically.
MUSICAL_ROLES = re.compile(r"arrang|conduct|compos|leader|bandleader|orchestra", re.I)


def instrument_family(instrument: str) -> str:
    text = instrument.lower()
    # "bass clarinet" / "bass saxophone" / "bass trombone" belong to the horn,
    # not the bass, so test the more specific families first.
    if "bass clarinet" in text:
        return "Clarinet"
    if "bass sax" in text:
        return "Saxophone"
    if "bass trombone" in text:
        return "Trombone"
    if "bass flute" in text:
        return "Flute"
    for fam, rx in _FAMILY_RX:
        if rx.search(text):
            return fam
    if MUSICAL_ROLES.search(text):
        return "Arranger/leader"
    return "Other"


def split_instruments(text: str) -> list[str]:
    """Split "tenor saxophone, flute and piano (tracks 1–3)" into parts."""
    text = re.sub(r"\[[^\]]*\]", "", text)  # footnotes
    text = re.sub(r"\([^)]*\)", "", text)  # track / take notes
    text = re.sub(r"\bon tracks?\b.*$", "", text, flags=re.I)
    parts = re.split(r",|;|/|&|\band\b|\bplus\b", text)
    out = []
    for p in parts:
        p = re.sub(r"\s+", " ", p).strip(" .:–—-").lower()
        if p and len(p) < 60:
            out.append(p)
    return out


def is_playing_credit(instruments: list[str]) -> bool:
    if not instruments:
        return False
    for inst in instruments:
        if instrument_family(inst) not in ("Other",):
            return True
        if not NON_PLAYING.search(inst) and re.fullmatch(r"[a-z][a-z '\-]{2,30}", inst):
            # Unknown but not obviously technical (e.g. "whistling"): keep.
            return True
    return False


_PARTICLES = {"de", "da", "del", "della", "der", "van", "von", "la", "le", "du", "dos", "di", "y", "st."}


def looks_like_person(name: str) -> bool:
    """Reject prose that slipped into a personnel list ("Arrangements are by
    Duke Ellington"): every word must be capitalised, a particle, or a
    quoted nickname."""
    words = name.replace("’", "'").split()
    if not 1 < len(words) <= 6 and not (len(words) == 1 and words[0][:1].isupper()):
        return False
    for w in words:
        w2 = w.strip("\"“”'‘’().,")
        if not w2:
            continue
        if w2[0].isupper() or w2.lower() in _PARTICLES or w[0] in "\"“'‘(":
            continue
        return False
    return True
