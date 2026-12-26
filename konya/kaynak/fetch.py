#!/usr/bin/env python3
"""Download Konya urban OSM boundaries and roads from Overpass."""
import json, os, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
os.makedirs(DATA, exist_ok=True)

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

ADM = """[out:json][timeout:180];
(
  relation["boundary"="administrative"]["admin_level"="8"](37.80,32.35,38.06,32.70);
  relation["boundary"="administrative"]["admin_level"="6"](37.80,32.35,38.06,32.70);
);
out geom;
"""

ROADS = """[out:json][timeout:180];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"](37.820,32.400,38.040,32.610);
  way["natural"="water"](37.820,32.400,38.040,32.610);
  way["waterway"~"^(river|stream|canal)$"](37.820,32.400,38.040,32.610);
);
out geom;
"""


def fetch(query, dest):
    body = urllib.parse.urlencode({"data": query}).encode()
    last = None
    for url in MIRRORS:
        for attempt in range(2):
            try:
                req = urllib.request.Request(url, data=body, headers={"User-Agent": "marti-paket-konya-map/1.0"})
                with urllib.request.urlopen(req, timeout=180) as r:
                    raw = r.read()
                parsed = json.loads(raw)
                if not parsed.get("elements"):
                    raise RuntimeError("empty Overpass response")
                with open(dest, "wb") as f:
                    f.write(raw)
                print(f"wrote {dest} from {url} ({len(parsed['elements'])} elements)")
                return
            except Exception as e:
                last = e
                print(f"fail {url} attempt {attempt+1}: {e}")
                time.sleep(2 + attempt * 3)
    raise SystemExit(f"Overpass failed: {last}")


if __name__ == "__main__":
    which = sys.argv[1:] or ["adm", "roads"]
    if "adm" in which:
        fetch(ADM, os.path.join(DATA, "adm.json"))
    if "roads" in which:
        fetch(ROADS, os.path.join(DATA, "roads-raw.json"))
