"""Discogs fallback for albums Wikipedia can't cover.

Many entries on the list are CD-era compilations ("The Complete Savoy and
Dial Sessions") that have no Wikipedia article, or an article without a
Personnel section. Discogs release pages usually list credits for them.

Auth: Discogs search needs a personal access token. Either set
DISCOGS_TOKEN in the environment, or let a proxy add the Authorization
header. The token is never written to disk or committed.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path

import requests

from normalize import clean_display_name, is_playing_credit, looks_like_person, split_instruments
from wikipedia import USER_AGENT, title_similarity

API = "https://api.discogs.com"


class DiscogsUnavailable(Exception):
    """No access (host blocked or no token): skip the fallback, log once."""


class Discogs:
    def __init__(self, cache_dir: Path | None, delay: float = 1.1):
        self.session = requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        token = os.environ.get("DISCOGS_TOKEN")
        if token:
            self.session.headers["Authorization"] = f"Discogs token={token}"
        self.cache_dir = cache_dir
        self.delay = delay  # 60 requests/minute when authenticated
        if cache_dir:
            cache_dir.mkdir(parents=True, exist_ok=True)

    def get(self, path: str, **params) -> dict:
        key = hashlib.sha1(json.dumps([path, params], sort_keys=True).encode()).hexdigest()
        cached = self.cache_dir / f"{key}.json" if self.cache_dir else None
        if cached and cached.exists():
            return json.loads(cached.read_text())
        for attempt in range(5):
            try:
                resp = self.session.get(API + path, params=params, timeout=30)
            except requests.ConnectionError as exc:
                raise DiscogsUnavailable(f"cannot reach api.discogs.com: {exc}") from exc
            if resp.status_code in (401, 403):
                raise DiscogsUnavailable(f"HTTP {resp.status_code}: token missing or rejected")
            if resp.status_code == 429 or resp.status_code >= 500:
                wait = 10 * (attempt + 1)
                print(f"    (discogs rate limited, waiting {wait}s)", file=sys.stderr, flush=True)
                time.sleep(wait)
                continue
            if resp.status_code == 404:
                return {}
            resp.raise_for_status()
            data = resp.json()
            if cached:
                cached.write_text(json.dumps(data))
            time.sleep(self.delay)
            return data
        raise requests.HTTPError(f"Discogs kept rate limiting {path}")


def _artist_name(raw: str) -> str:
    # Discogs disambiguates namesakes as "Bill Evans (2)"; drop the number.
    return clean_display_name(re.sub(r"\s*\(\d+\)$", "", raw.strip().rstrip("*")))


def _role_instruments(role: str) -> list[str]:
    role = re.sub(r"\[[^\]]*\]", "", role)  # "Saxophone [Tenor]" -> keep base
    return split_instruments(role)


def credits_from_release(release: dict) -> list[dict]:
    out: dict[str, dict] = {}
    for ea in release.get("extraartists", []):
        insts = _role_instruments(ea.get("role", ""))
        # Discogs writes "Saxophone [Tenor]"; put the detail back in front.
        detail = re.findall(r"\[([^\]]+)\]", ea.get("role", ""))
        if detail and len(insts) == 1:
            insts = [f"{detail[0].lower()} {insts[0]}"]
        if not is_playing_credit(insts):
            continue
        name = _artist_name(ea.get("name", ""))
        if not name or name.lower() in ("various", "unknown artist") or not looks_like_person(name):
            continue
        c = out.setdefault(name, {
            "name": name, "wiki": None, "discogs_id": ea.get("id"), "instruments": [],
            # "Bill Evans (2)" is a namesake: never merge it with another
            # musician on name alone.
            "namesake": bool(re.search(r"\(\d+\)\s*\*?$", ea.get("name", ""))),
        })
        for i in insts:
            if i not in c["instruments"]:
                c["instruments"].append(i)
    return list(out.values())


def find_release(dg: Discogs, entry: dict, leader_names: list[str]) -> tuple[dict | None, list[str]]:
    """Search Discogs for the edition the list names; return the release
    with the most playing credits among the best title matches."""
    artist = leader_names[0] if leader_names else entry["artist"]
    tried = []
    params = {"type": "release", "release_title": entry["title"], "artist": artist, "per_page": 15}
    results = dg.get("/database/search", **params).get("results", [])
    if not results:
        results = dg.get("/database/search", type="release", q=f"{artist} {entry['title']}", per_page=15).get("results", [])
    scored = []
    for r in results:
        # Search titles look like "Charlie Parker - The Complete Savoy & Dial ...".
        title = r.get("title", "").split(" - ", 1)[-1]
        sim = title_similarity(entry["title"], title)
        if sim < 0.7:
            tried.append(f"{r.get('title')}: title similarity {sim:.2f}")
            continue
        year_bonus = 0.2 if str(entry.get("release_year")) == str(r.get("year")) else 0
        label_bonus = 0.1 if any(entry["label"].lower() in (l or "").lower() for l in r.get("label", [])) else 0
        scored.append((sim + year_bonus + label_bonus, r))
    scored.sort(key=lambda x: -x[0])
    best, best_credits = None, []
    for _, r in scored[:3]:
        rel = dg.get(f"/releases/{r['id']}")
        creds = credits_from_release(rel)
        tried.append(f"release {r['id']} {r.get('title')}: {len(creds)} credits")
        if len(creds) > len(best_credits):
            best, best_credits = rel, creds
    if best is None:
        return None, tried or ["no search results"]
    best["_credits"] = best_credits
    return best, tried
