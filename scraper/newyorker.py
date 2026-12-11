"""Parse the album list out of the New Yorker article.

Source: David Remnick (with Richard Brody), "100 Essential Jazz Albums",
The New Yorker, May 2008.

Each album is a paragraph shaped like

    Fats Waller, “Handful of Keys” (Proper, 2004; tracks recorded 1922-43).

The year in the parentheses is the release year of the edition the list
recommends (often a CD reissue). The recording years, when given, follow
"tracks recorded". A few entries deviate from the pattern (an em dash instead
of a semicolon, a missing closing quote, a two-volume entry); those are
handled below and noted in the entry's "notes".
"""
from __future__ import annotations

import re

from bs4 import BeautifulSoup

URL = "https://www.newyorker.com/magazine/2008/05/19/100-essential-jazz-albums"

_ENTRY = re.compile(
    r"^(?P<artist>.+?),\s*[“\"]\s*(?P<title>.+?)\s*(?:[”\"]\s*)?"
    r"\((?P<label>[^;()—]*?),\s*(?P<year>\d{4})"
    r"(?:\s*[;—–]\s*(?P<recorded>[^)]*))?\)"
    r"(?P<rest>.*)$"
)
_EXTRA_VOLUME = re.compile(
    r"^,\s*(?P<vol>Vol\.\s*\d+)\s*\((?P<label>[^,()]*),\s*(?P<year>\d{4})"
    r"(?:;\s*(?P<recorded>[^)]*))?\)\.?$"
)
_RECORDED_YEARS = re.compile(r"(?:18|19|20)\d{2}")


def _text(p) -> str:
    text = p.get_text(" ", strip=True)
    text = re.sub(r"\s+", " ", text)
    # get_text(" ") puts spaces inside the curly quotes around link text.
    text = re.sub(r"“\s+", "“", text)
    text = re.sub(r"\s+”", "”", text)
    return text.strip()


def _recording_years(recorded: str | None, release_year: int) -> tuple[int, int]:
    """Earliest and latest recording year, e.g. "tracks recorded 1922-43"."""
    if not recorded:
        return release_year, release_year
    recorded = recorded.replace("–", "-")
    years = [int(y) for y in _RECORDED_YEARS.findall(recorded)]
    # Expand two-digit ends of ranges: "1925-29" -> 1929.
    for m in re.finditer(r"((?:18|19|20)\d{2})\s*[-–]\s*(\d{2})(?!\d)", recorded):
        years.append(int(m.group(1)[:2] + m.group(2)))
    if not years:
        return release_year, release_year
    return min(years), max(years)


def parse_entry(text: str) -> dict | None:
    m = _ENTRY.match(text)
    if not m:
        return None
    notes = []
    title = m["title"].strip().rstrip("”\"").strip()
    if "”" not in text:
        notes.append("closing quote missing in the article")
    if "—" in text[m.start("label"):]:
        notes.append("em dash instead of semicolon in the article")
    extra_titles = []
    rest = m["rest"].strip()
    if rest and rest != ".":
        extra = _EXTRA_VOLUME.match(rest)
        if extra:
            base = re.sub(r",?\s*Vol\.\s*\d+$", "", title)
            extra_titles.append(f"{base}, {extra['vol']}")
            notes.append(f"entry also recommends {extra['vol']}")
        else:
            notes.append(f"unparsed trailing text: {rest!r}")
    release_year = int(m["year"])
    rec_from, rec_to = _recording_years(m["recorded"], release_year)
    if not m["recorded"]:
        # No "tracks recorded" note: a year in the title ("Ellington at
        # Newport 1956", "Night Whispers: 1938-46") is a better guess at
        # when the music was made than the reissue date.
        t_from, t_to = _recording_years(title, release_year)
        if t_from < release_year:
            rec_from, rec_to = t_from, t_to
            notes.append("recording year taken from the album title")
    return {
        "artist": m["artist"].strip(),
        "title": title,
        "extra_titles": extra_titles,
        "label": m["label"].strip(),
        "release_year": release_year,
        "recorded": (m["recorded"] or "").replace("tracks recorded", "").strip() or None,
        "year": rec_from,  # first recording year: what the graph sorts and shows
        "year_to": rec_to,
        "notes": notes,
        "raw": text,
    }


def parse_list(html: str) -> tuple[list[dict], list[dict]]:
    """Return (albums, failures). Failures are list-looking paragraphs that
    did not parse, so nothing is dropped silently."""
    soup = BeautifulSoup(html, "html.parser")
    albums, failures = [], []
    for p in soup.find_all("p"):
        text = _text(p)
        if not text or len(text) > 400:
            continue
        entry = parse_entry(text)
        if entry:
            entry["rank"] = len(albums) + 1  # order in the article (roughly chronological)
            albums.append(entry)
        elif "“" in text and "(" in text and re.search(r"\b(?:19|20)\d{2}\b", text):
            failures.append({"stage": "newyorker", "text": text, "reason": "unparsed list entry"})
    return albums, failures


_GROUP_WORDS = re.compile(
    r"\b(the|trio|quartet|quintet|sextet|septet|octet|nonet|orchestra|big band|"
    r"band|ensemble|all[- ]stars|and his|& his|with)\b.*$",
    re.I,
)


_NOT_A_NAME = {"jazz", "messengers", "saxophone", "modern", "world", "swing", "rhythm"}


def leaders(artist: str) -> list[str]:
    """Best guess at the people named in an artist credit.

    "Charlie Haden and Hank Jones" -> both; "Joshua Redman Quartet" ->
    "Joshua Redman"; "World Saxophone Quartet" -> [] (a group, no leader).
    Used only to help confirm Wikipedia matches, never to invent personnel.
    """
    names = []
    for part in re.split(r"\s+(?:and|&)\s+|/|,", artist):
        part = re.sub(r"^the\s+", "", part.strip(), flags=re.I)
        cut = _GROUP_WORDS.sub("", part).strip()
        words = cut.lower().split()
        if len(words) >= 2 and not set(words) & _NOT_A_NAME:
            names.append(cut)
    return names
