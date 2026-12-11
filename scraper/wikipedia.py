"""Find each album's Wikipedia page and parse its Personnel section."""
from __future__ import annotations

import difflib
import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import unquote

import requests
from bs4 import BeautifulSoup, Tag

from normalize import (
    NON_PLAYING,
    clean_display_name,
    instrument_family,
    is_playing_credit,
    looks_like_person,
    name_key,
    split_instruments,
    strip_accents,
)

API = "https://en.wikipedia.org/w/api.php"
# Wikimedia rejects requests without a descriptive User-Agent. Set
# JAZZ_HANDS_UA to add your own contact details if you run this often.
USER_AGENT = os.environ.get(
    "JAZZ_HANDS_UA",
    "jazz-hands-scraper/1.0 (https://github.com/pphilips/jazz-hands) python-requests",
)

PERSONNEL_HEADING = re.compile(
    r"personnel|musicians|performers|line-?up|band members|credits", re.I
)
SKIP_HEADING = re.compile(
    r"production|technical|design|artwork|packaging|chart|release|track|reissue staff",
    re.I,
)
HEADING_TAGS = ("h2", "h3", "h4", "h5")
DASHES = re.compile(r"\s+[–—-]\s+|\s*[–—]\s*")


class CacheMiss(Exception):
    """Raised in cache-only mode when a response was never fetched."""


class Wiki:
    """Tiny MediaWiki API client with an on-disk cache, so reruns are cheap
    and polite."""

    def __init__(self, cache_dir: Path | None, delay: float = 1.0, cache_only: bool = False):
        self.cache_only = cache_only
        self.session = requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        self.cache_dir = cache_dir
        self.delay = delay
        if cache_dir:
            cache_dir.mkdir(parents=True, exist_ok=True)

    def get(self, **params) -> dict:
        params = {"format": "json", "formatversion": "2", **params}
        key = hashlib.sha1(json.dumps(params, sort_keys=True).encode()).hexdigest()
        path = self.cache_dir / f"{key}.json" if self.cache_dir else None
        if path and path.exists():
            return json.loads(path.read_text())
        if self.cache_only:
            raise CacheMiss(params.get("page") or params.get("titles") or params.get("srsearch"))
        for attempt in range(6):
            resp = self.session.get(API, params={**params, "maxlag": "5"}, timeout=30)
            if resp.status_code == 429 or resp.status_code >= 500:
                wait = resp.headers.get("Retry-After")
                wait = float(wait) + 1 if wait and wait.isdigit() else 5 * 2 ** attempt
                print(f"    (rate limited, waiting {wait:.0f}s)", file=sys.stderr, flush=True)
                time.sleep(min(wait, 120))
                continue
            resp.raise_for_status()
            break
        else:
            resp.raise_for_status()
        data = resp.json()
        if path:
            path.write_text(json.dumps(data))
        time.sleep(self.delay)
        return data

    def existing(self, titles: list[str]) -> dict[str, str]:
        """Which of these titles exist? Maps each existing title to its
        final page title (after redirects). One request for up to 50."""
        data = self.get(action="query", titles="|".join(titles), redirects="1")
        q = data.get("query", {})
        norm = {n["from"]: n["to"] for n in q.get("normalized", [])}
        redir = {r["from"]: r["to"] for r in q.get("redirects", [])}
        present = {p["title"] for p in q.get("pages", []) if not p.get("missing") and not p.get("invalid")}
        out = {}
        for t in titles:
            final = redir.get(norm.get(t, t), norm.get(t, t))
            if final in present:
                out[t] = final
        return out

    def parse(self, title: str) -> dict | None:
        data = self.get(action="parse", page=title, prop="text|displaytitle", redirects="1")
        if "error" in data:
            return None
        return data["parse"]

    def search(self, query: str, limit: int = 6) -> list[str]:
        data = self.get(action="query", list="search", srsearch=query, srlimit=str(limit))
        return [hit["title"] for hit in data.get("query", {}).get("search", [])]

    def resolve_redirects(self, titles: list[str]) -> dict[str, str]:
        """Map each title to the page it finally lands on (handles name
        variants such as "Julian Adderley" -> "Cannonball Adderley")."""
        out = {t: t for t in titles}
        unique = sorted(set(titles))
        for i in range(0, len(unique), 50):
            batch = unique[i : i + 50]
            try:
                data = self.get(action="query", titles="|".join(batch), redirects="1")
            except CacheMiss:
                continue  # offline: keep titles as linked
            q = data.get("query", {})
            norm = {n["from"]: n["to"] for n in q.get("normalized", [])}
            redir = {r["from"]: r["to"] for r in q.get("redirects", [])}
            for t in batch:
                t2 = norm.get(t, t)
                out[t] = redir.get(t2, t2)
        return out


# ---------------------------------------------------------------------------
# Finding the album page
# ---------------------------------------------------------------------------


def _norm_title(text: str) -> str:
    text = strip_accents(text).lower()
    text = re.sub(r"\([^)]*\)", "", text)  # "(album)", "(Miles Davis album)"
    text = text.replace("&", " and ").replace("’", "'")
    text = re.sub(r"[^a-z0-9 ]+", " ", text)
    text = re.sub(r"\b(the|a|an)\b", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def title_similarity(a: str, b: str) -> float:
    na, nb = _norm_title(a), _norm_title(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    ratio = difflib.SequenceMatcher(None, na, nb).ratio()
    short, long_ = sorted((na, nb), key=len)
    if short in long_ and len(short) >= 0.5 * len(long_):
        ratio = max(ratio, 0.8)
    return ratio


def _infobox(soup: BeautifulSoup) -> Tag | None:
    return soup.find("table", class_=re.compile(r"infobox"))


def looks_like_album(page: dict, entry: dict, leader_names: list[str]) -> tuple[bool, str]:
    soup = BeautifulSoup(page["text"], "html.parser")
    if soup.find(id="disambigbox") or soup.find(class_="dmbox-disambig"):
        return False, "disambiguation page"
    box = _infobox(soup)
    box_text = box.get_text(" ", strip=True).lower() if box else ""
    lead = " ".join(p.get_text(" ", strip=True) for p in soup.find_all("p", limit=3)).lower()
    if any(name_key(page["title"]) == name_key(n) for n in leader_names + [entry["artist"]]):
        return False, "page is about the artist, not the album"
    albumish = bool(
        re.search(r"\b(album|box set|compilation|ep|soundtrack|recordings?)\b[^.]{0,20}? by\b", box_text)
        or re.search(r"\b(is|was) an?\b[^.]{0,80}\b(album|compilation|box set|anthology)\b", lead)
    )
    if not albumish:
        return False, "page is not about an album"
    # Who the album is credited to: "Studio album by Miles Davis Released ...".
    credit = re.search(
        r"\b(?:album|box set|compilation|ep|soundtrack|recordings?)\b[^.]{0,20}? by (.{0,80}?)(?: released| recorded| genre|$)",
        box_text,
    )
    haystack = strip_accents(credit.group(1) if credit else lead[:400])
    surnames = [strip_accents(n.split()[-1]).lower() for n in leader_names]
    if surnames and not any(s in haystack for s in surnames):
        return False, f"credited to someone else ({haystack[:40]!r})"
    if not surnames:
        # Groups with no leader: require the group name instead.
        group = strip_accents(entry["artist"]).lower().replace("the ", "")
        if group.split()[0] not in haystack:
            return False, "group not mentioned in the album credit"
    return True, ""


def find_album_page(wiki: Wiki, entry: dict, leader_names: list[str]) -> tuple[list[dict], list[str]]:
    """Return (pages, attempts). Usually one page; two for an entry that
    recommends two volumes."""
    titles = [entry["title"]] + entry.get("extra_titles", [])
    found, attempts = [], []
    for title in titles:
        page, tried = _find_one(wiki, title, entry, leader_names)
        attempts.extend(tried)
        if page:
            found.append(page)
    return found, attempts


def _find_one(wiki: Wiki, title: str, entry: dict, leader_names: list[str]):
    artist = leader_names[0] if leader_names else entry["artist"]
    plain = title.replace("’", "'")
    guesses = [f"{plain} ({artist} album)", f"{plain} (album)", plain]
    tried = []
    seen = set()
    exists = wiki.existing(guesses)
    for g in guesses:
        if g not in exists:
            tried.append(f"{g}: no page")
            continue
        if exists[g] in seen:
            continue
        page = wiki.parse(exists[g])
        if not page:
            tried.append(f"{g}: no page")
            continue
        if page["title"] in seen:
            continue
        seen.add(page["title"])
        ok, why = looks_like_album(page, entry, leader_names)
        sim = title_similarity(title, page["title"])
        if ok and sim >= 0.6:
            page["match"] = {"how": "direct", "query": g, "similarity": round(sim, 2)}
            return page, tried
        tried.append(f"{g} -> {page['title']}: {why or f'title similarity {sim:.2f}'}")
    # One search per title: Wikipedia rate-limits shared cloud IPs hard, and
    # extra query variants rarely found anything the first one missed.
    for query in (f"{plain} {artist} album",):
        for hit in wiki.search(query):
            if hit in seen:
                continue
            seen.add(hit)
            sim = title_similarity(title, hit)
            if sim < 0.75:
                continue
            page = wiki.parse(hit)
            if not page:
                continue
            ok, why = looks_like_album(page, entry, leader_names)
            if ok:
                page["match"] = {"how": "search", "query": query, "similarity": round(sim, 2)}
                return page, tried
            tried.append(f"search {query!r} -> {hit}: {why}")
    return None, tried


# ---------------------------------------------------------------------------
# Parsing the Personnel section
# ---------------------------------------------------------------------------


def _heading_of(el: Tag) -> Tag | None:
    """Return the h2..h5 element if el is a heading or a heading wrapper."""
    if el.name in HEADING_TAGS:
        return el
    if el.name == "div" and "mw-heading" in (el.get("class") or []):
        return el.find(HEADING_TAGS)
    return None


def _strip_noise(li: Tag) -> Tag:
    li = BeautifulSoup(str(li), "html.parser").find(li.name)
    for junk in li.select("sup.reference, span.mw-editsection, style"):
        junk.decompose()
    return li


def _link_title(a: Tag) -> str | None:
    href = a.get("href", "")
    if not href.startswith("/wiki/") or "redlink=1" in href or ":" in href[6:]:
        return None
    return unquote(href[6:].split("#")[0]).replace("_", " ")


def parse_credit(li: Tag) -> list[dict]:
    """Parse one personnel bullet into zero or more credits.

    Handles "Name – instrument(s)", "Name: instrument", "Name (instrument)",
    and the big-band form "Trumpets: A, B, C".
    """
    li = _strip_noise(li)
    for nested in li.find_all(["ul", "ol", "dl"]):
        nested.extract()
    for small in li.find_all("small"):  # track notes
        small.decompose()
    text = re.sub(r"\s+", " ", li.get_text(" ", strip=True)).strip()
    text = text.replace(" ,", ",")
    if not text:
        return []
    links = [(a.get_text(" ", strip=True), _link_title(a)) for a in li.find_all("a")]

    # Big-band form: "Trumpets: Cootie Williams, Rex Stewart".
    m = re.match(r"^([A-Za-z ,/&]+?)\s*:\s*(.+)$", text)
    if m and instrument_family(m.group(1)) not in ("Other", "Arranger/leader"):
        insts = split_instruments(m.group(1))
        insts = [re.sub(r"s$", "", i) if i.endswith("s") and not i.endswith("bass") else i for i in insts]
        names = [n for n in re.split(r",|\band\b|;", m.group(2)) if n.strip()]
        out = []
        for n in names:
            n = clean_display_name(re.sub(r"\([^)]*\)", "", n))
            if len(n.split()) < 2 or len(n) > 40 or not looks_like_person(n):
                continue
            out.append({"name": n, "wiki": _match_link(n, links), "instruments": insts})
        return out

    parts = DASHES.split(text, maxsplit=1)
    if len(parts) == 2:
        name, inst_text = parts
    else:
        m = re.match(r"^(.+?)\s*[:,]\s*(.+)$", text) or re.match(r"^(.+?)\s*\((.+)\)$", text)
        if not m:
            return []
        name, inst_text = m.group(1), m.group(2)
    instruments = split_instruments(inst_text)
    if not is_playing_credit(instruments):
        return []
    name = clean_display_name(re.sub(r"\([^)]*\)", "", name))
    # Section lists: "Chris Griffin, Ziggy Elman, Harry James – trumpet".
    pieces = [clean_display_name(p) for p in re.split(r",|\band\b|&", name) if p.strip()]
    if len(pieces) > 1 and all(1 < len(p.split()) <= 4 for p in pieces):
        names = pieces
    else:
        names = [name]
    out = []
    for n in names:
        if not n or len(n) > 50 or re.search(r"\d", n) or not looks_like_person(n):
            continue
        out.append({"name": n, "wiki": _match_link(n, links), "instruments": list(instruments)})
    return out


def _match_link(name: str, links: list[tuple[str, str | None]]) -> str | None:
    key = name_key(name)
    for text, title in links:
        if title and (name_key(text) == key or text.strip() == name.strip()):
            return title
    # The first link usually wraps the musician even when its text differs
    # slightly (e.g. a nickname in quotes).
    if links and links[0][1] and difflib.SequenceMatcher(
        None, name_key(links[0][0]), key
    ).ratio() > 0.7:
        return links[0][1]
    return None


def parse_personnel(html: str) -> tuple[list[dict], str]:
    """Return (credits, status). Status is "ok", "no personnel section" or
    "personnel section empty"."""
    soup = BeautifulSoup(html, "html.parser")
    root = soup.find(class_="mw-parser-output") or soup
    blocks = list(root.children)
    credits: list[dict] = []
    found_section = False
    i = 0
    while i < len(blocks):
        el = blocks[i]
        h = _heading_of(el) if isinstance(el, Tag) else None
        if h is not None and PERSONNEL_HEADING.search(h.get_text()) and not SKIP_HEADING.search(h.get_text()):
            found_section = True
            level = int(h.name[1])
            skipping = False
            i += 1
            while i < len(blocks):
                el = blocks[i]
                if not isinstance(el, Tag):
                    i += 1
                    continue
                sub = _heading_of(el)
                if sub is not None:
                    if int(sub.name[1]) <= level:
                        break
                    skipping = bool(SKIP_HEADING.search(sub.get_text())) and not PERSONNEL_HEADING.search(
                        re.sub(r"production|technical", "", sub.get_text(), flags=re.I)
                    )
                    i += 1
                    continue
                if el.name in ("p", "dl"):
                    label = el.get_text(" ", strip=True)
                    if label and len(label) < 60 and (el.find("b") or el.name == "dl"):
                        skipping = bool(SKIP_HEADING.search(label) or NON_PLAYING.search(label))
                if not skipping:
                    for li in el.find_all("li") if el.name in ("ul", "ol", "div", "dl") else []:
                        credits.extend(parse_credit(li))
                i += 1
            continue
        i += 1
    if not found_section:
        return [], "no personnel section"
    if not credits:
        return [], "personnel section empty"
    return _dedupe(credits), "ok"


def _dedupe(credits: list[dict]) -> list[dict]:
    """Same musician listed twice (e.g. two sessions): merge instruments."""
    merged: dict[str, dict] = {}
    for c in credits:
        key = c["wiki"] or name_key(c["name"])
        if key in merged:
            for inst in c["instruments"]:
                if inst not in merged[key]["instruments"]:
                    merged[key]["instruments"].append(inst)
            merged[key]["wiki"] = merged[key]["wiki"] or c["wiki"]
        else:
            merged[key] = {**c, "instruments": list(c["instruments"])}
    return list(merged.values())
