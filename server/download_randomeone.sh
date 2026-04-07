#!/usr/bin/env bash
set -euo pipefail

# Configuration
USER="randomeone"
DEST="${HOME}/Downloads/deviantart"
LIMIT=24

# Ensure destination directory exists
mkdir -p "${DEST}"

# Inline Python helper – does all the heavy lifting
python3 - <<'PY'
import sys, json, os, urllib.request, urllib.parse, pathlib, time
from html.parser import HTMLParser

USER = "randomeone"
DEST = pathlib.Path(os.path.expanduser("${HOME}/Downloads/deviantart"))
LIMIT = 24
OFFSET = 0
GALLERY_URL = "https://backend.deviantart.com/v1/gallery"

class OGImageParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.image_url = None
    def handle_starttag(self, tag, attrs):
        if tag == "meta":
            attrs = dict(attrs)
            if attrs.get("property") == "og:image":
                self.image_url = attrs.get("content")

def fetch_json(offset):
    query = f"?username={USER}&offset={offset}&limit={LIMIT}"
    with urllib.request.urlopen(GALLERY_URL + query) as resp:
        return json.load(resp)

def fetch_og_image(page_url):
    req = urllib.request.Request(page_url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req) as resp:
        html = resp.read().decode()
    parser = OGImageParser()
    parser.feed(html)
    return parser.image_url

def download_image(url, dest_path):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req) as resp, open(dest_path, "wb") as out:
        out.write(resp.read())

while True:
    data = fetch_json(OFFSET)
    deviations = data.get("results", [])
    if not deviations:
        break
    for dev in deviations:
        art_url = dev.get("url")
        if not art_url:
            continue
        img_url = fetch_og_image(art_url)
        if not img_url:
            print(f"[WARN] No image found for {art_url}", file=sys.stderr)
            continue
        filename = urllib.parse.unquote(os.path.basename(urllib.parse.urlparse(img_url).path))
        dest_file = DEST / filename
        if dest_file.is_file():
            print(f"[SKIP] {filename} already exists")
            continue
        print(f"[DOWNLOAD] {filename} -> {dest_file}")
        try:
            download_image(img_url, dest_file)
            time.sleep(0.5)
        except Exception as e:
            print(f"[ERROR] {e} while downloading {img_url}", file=sys.stderr)
    OFFSET += LIMIT
PY

echo "✅ All artworks have been saved to ${DEST}"
