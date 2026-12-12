"""Fetch a cover for each record in the seed lists from the Discogs API, save
it as covers/seeds/<rid>.jpg (300x300, center-cropped, like covers/NNN.jpg) and
set it as the album's 6th field in data/seeds/<id>.json.

Usage: DISCOGS_TOKEN=... python seed_covers.py [ID ...]
Already-saved covers are reused, so a rerun only fetches what's missing.
"""
import io, json, os, sys, time, urllib.request
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "covers" / "seeds"
UA = "jazz-hands/0.1 +https://github.com/pphilips/jazz-hands"
HDR = {"User-Agent": UA, "Authorization": f"Discogs token={os.environ['DISCOGS_TOKEN']}"}

def get(url, headers):
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 429: time.sleep(30); continue
            if e.code == 404: return None
            raise
        except Exception:
            time.sleep(5)
    return None

def cover(rid):
    path = OUT / f"{rid}.jpg"
    if path.exists(): return path
    raw = get(f"https://api.discogs.com/releases/{rid}", HDR)
    time.sleep(1.1)                     # 60 requests a minute with a token
    if not raw: return None
    imgs = json.loads(raw).get("images") or []
    imgs.sort(key=lambda i: i.get("type") != "primary")
    for im in imgs:
        data = get(im["uri"], {"User-Agent": UA})
        if not data: continue
        img = Image.open(io.BytesIO(data)).convert("RGB")
        s = min(img.size)
        img = img.crop(((img.width - s) // 2, (img.height - s) // 2, (img.width + s) // 2, (img.height + s) // 2))
        img.resize((300, 300), Image.LANCZOS).save(path, quality=82)
        return path
    return None

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    ids = sys.argv[1:] or [e["id"] for e in json.loads((ROOT / "data/seeds/index.json").read_text()) if e["id"] != "newyorker"]
    for lid in ids:
        f = ROOT / "data" / "seeds" / f"{lid}.json"
        doc = json.loads(f.read_text())
        n = 0
        for al in doc["albums"]:
            p = cover(al[0])
            del al[5:]
            if p: al.append(f"covers/seeds/{p.name}"); n += 1
        f.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"{lid}: {n} of {len(doc['albums'])} covers", file=sys.stderr)

if __name__ == "__main__":
    main()
