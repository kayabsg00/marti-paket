#!/usr/bin/env python3
"""Pack Turkey discovery data and reuse EDS GeoJSON for the ets/ PWA."""
import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent
ROOT = OUT.parent
SRC = Path("/tmp/ets-data")

FOCUS = {"Konya", "Isparta", "Antalya", "Burdur", "Denizli", "Afyon"}
AFYON_LABEL = {"Afyon": "Afyonkarahisar"}


def rnd(n, p=4):
    return round(float(n), p)


def simplify_ring(ring, p=4):
    out = []
    prev = None
    for c in ring:
        q = [rnd(c[0], p), rnd(c[1], p)]
        if q != prev:
            out.append(q)
            prev = q
    if out and out[0] != out[-1]:
        out.append(out[0][:])
    return out


def simplify_geom(geom, p=4):
    t = geom["type"]
    if t == "Polygon":
        return {"type": t, "coordinates": [simplify_ring(r, p) for r in geom["coordinates"]]}
    if t == "MultiPolygon":
        return {
            "type": t,
            "coordinates": [[simplify_ring(r, p) for r in poly] for poly in geom["coordinates"]],
        }
    return geom


def centroid(geom):
    if geom["type"] == "Polygon":
        ring = geom["coordinates"][0]
    else:
        ring = max(geom["coordinates"], key=lambda p: len(p[0]))[0]
    xs = [c[0] for c in ring]
    ys = [c[1] for c in ring]
    return sum(xs) / len(xs), sum(ys) / len(ys)


def pip(x, y, geom):
    def inring(ring):
        c = False
        for i in range(len(ring)):
            x1, y1 = ring[i - 1][0], ring[i - 1][1]
            x2, y2 = ring[i][0], ring[i][1]
            if ((y1 > y) != (y2 > y)) and (x < (x2 - x1) * (y - y1) / ((y2 - y1) or 1e-18) + x1):
                c = not c
        return c

    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    for poly in polys:
        if inring(poly[0]) and not any(inring(h) for h in poly[1:]):
            return True
    return False


def label_of(geom):
    x, y = centroid(geom)
    return [rnd(x, 5), rnd(y, 5)]


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def dump(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote", path, os.path.getsize(path))


def provinces():
    src = SRC / "tr-cities.json"
    if not src.exists():
        src = SRC / "tr-cities-utf8.json"
    raw = load_json(src)
    feats = []
    for f in raw["features"]:
        name = AFYON_LABEL.get(f["properties"]["name"], f["properties"]["name"])
        geom = simplify_geom(f["geometry"], 3)
        feats.append(
            {
                "type": "Feature",
                "properties": {
                    "id": "p:" + name,
                    "name": name,
                    "kind": "il",
                    "lx": label_of(f["geometry"])[0],
                    "ly": label_of(f["geometry"])[1],
                },
                "geometry": geom,
            }
        )
    dump(OUT / "provinces.geojson", {"type": "FeatureCollection", "features": feats})
    return raw


def districts(prov_raw):
    adm = load_json(SRC / "adm2.geojson")
    feats = []
    for f in adm["features"]:
        cx, cy = centroid(f["geometry"])
        hit = None
        for pf in prov_raw["features"]:
            if pip(cx, cy, pf["geometry"]):
                hit = pf["properties"]["name"]
                break
        if hit not in FOCUS:
            continue
        il = AFYON_LABEL.get(hit, hit)
        name = f["properties"]["shapeName"]
        geom = simplify_geom(f["geometry"], 4)
        lx, ly = label_of(f["geometry"])
        feats.append(
            {
                "type": "Feature",
                "properties": {
                    "id": f"d:{il}:{name}",
                    "name": name,
                    "il": il,
                    "kind": "ilce",
                    "lx": lx,
                    "ly": ly,
                },
                "geometry": geom,
            }
        )
    dump(OUT / "districts.geojson", {"type": "FeatureCollection", "features": feats})


def mahalle():
    feats = []
    for city, path in (("konya", ROOT / "konya" / "regions.geojson"), ("isparta", ROOT / "isparta" / "regions.geojson")):
        raw = load_json(path)
        for f in raw["features"]:
            p = f["properties"]
            feats.append(
                {
                    "type": "Feature",
                    "properties": {
                        "id": f"m:{city}:{p['name']}",
                        "name": p["name"],
                        "city": city,
                        "kind": "mahalle",
                        "lx": p["lx"],
                        "ly": p["ly"],
                    },
                    "geometry": f["geometry"],
                }
            )
    dump(OUT / "mahalle.geojson", {"type": "FeatureCollection", "features": feats})


def decode_delta(a):
    pts = []
    x = y = 0
    for i in range(0, len(a), 2):
        x += a[i]
        y += a[i + 1]
        pts.append([x / 1e5, y / 1e5])
    return pts


def roads():
    cities = []
    for city, path in (("konya", ROOT / "konya" / "roads.json"), ("isparta", ROOT / "isparta" / "roads.json")):
        raw = load_json(path)
        cities.append({"id": city, "r": raw["r"], "w": raw["w"], "l": raw["l"]})
    eds = load_json(ROOT / "eds" / "eds.geojson")
    highways = []
    for f in eds["features"]:
        if f["properties"].get("kind") == "route" and f["geometry"]["type"] == "LineString":
            line = [[rnd(c[0], 5), rnd(c[1], 5)] for c in f["geometry"]["coordinates"]]
            highways.append(line)
        if f["properties"].get("kind") in ("corridor", "corridor_egm") and f["geometry"]["type"] == "LineString":
            line = [[rnd(c[0], 5), rnd(c[1], 5)] for c in f["geometry"]["coordinates"]]
            highways.append(line)
    dump(OUT / "roads.json", {"cities": cities, "highways": highways})


def eds():
    raw = load_json(ROOT / "eds" / "eds.geojson")
    points = []
    corridors = []
    for f in raw["features"]:
        p = f["properties"]
        g = f["geometry"]
        kind = p.get("kind")
        if kind == "fixed_radar" and g["type"] == "Point":
            points.append(
                {
                    "id": "eds:" + (p.get("name") or str(len(points))),
                    "type": "eds",
                    "name": p.get("name") or "EDS",
                    "limit": p.get("limit"),
                    "road": p.get("road") or "",
                    "lng": g["coordinates"][0],
                    "lat": g["coordinates"][1],
                    "src": "eds",
                }
            )
        elif kind in ("corridor_endpoint", "egm_endpoint") and g["type"] == "Point":
            points.append(
                {
                    "id": "kp:" + (p.get("name") or str(len(points))),
                    "type": "kontrol",
                    "name": p.get("name") or "Kontrol noktası",
                    "limit": p.get("limit"),
                    "road": p.get("yol") or "",
                    "lng": g["coordinates"][0],
                    "lat": g["coordinates"][1],
                    "src": "eds",
                }
            )
        elif kind in ("corridor", "corridor_egm") and g["type"] == "LineString":
            corridors.append(
                {
                    "id": p.get("id") or p.get("name"),
                    "name": p.get("name") or "Hız koridoru",
                    "limit": p.get("limit"),
                    "coords": [[rnd(c[0], 5), rnd(c[1], 5)] for c in g["coordinates"]],
                }
            )
    dump(
        OUT / "eds.json",
        {
            "source": "eds/eds.geojson",
            "points": points,
            "corridors": corridors,
        },
    )


def demo_route():
    eds_raw = load_json(ROOT / "eds" / "eds.geojson")
    route = None
    for f in eds_raw["features"]:
        if f["properties"].get("kind") == "route" and f["properties"].get("route") == "A":
            route = f["geometry"]["coordinates"]
            break
    # Antalya çıkışı → Döşemealtı / Korkuteli radarları
    picked = []
    for lon, lat in route:
        if 30.34 <= lon <= 30.72 and 36.90 <= lat <= 37.06:
            picked.append([rnd(lon, 5), rnd(lat, 5)])
    if len(picked) < 8:
        picked = [[rnd(c[0], 5), rnd(c[1], 5)] for c in route[:180]]
    # keep every point but drop consecutive duplicates
    clean = [picked[0]]
    for p in picked[1:]:
        if p != clean[-1]:
            clean.append(p)
    dump(OUT / "demo.json", {"name": "Antalya–Korkuteli", "path": clean})


def main():
    if not (SRC / "adm2.geojson").exists():
        raise SystemExit("missing /tmp/ets-data — download boundaries first")
    prov = provinces()
    districts(prov)
    mahalle()
    roads()
    eds()
    demo_route()


if __name__ == "__main__":
    main()
