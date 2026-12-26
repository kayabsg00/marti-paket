#!/usr/bin/env python3
"""Build mahalle polygons from Overpass admin dump."""
import json, os
from math import cos, radians
from shapely.geometry import LineString, mapping
from shapely.ops import linemerge, polygonize, unary_union

HERE = os.path.dirname(os.path.abspath(__file__))
d = json.load(open(os.path.join(HERE, "data", "adm.json")))
mah, ilce = {}, {}
for e in d["elements"]:
    if e["type"] != "relation":
        continue
    tags = e.get("tags", {})
    lines = [
        LineString([(p["lon"], p["lat"]) for p in m["geometry"]])
        for m in e.get("members", [])
        if m.get("type") == "way" and "geometry" in m and len(m["geometry"]) >= 2
    ]
    if not lines:
        continue
    g = unary_union(list(polygonize(linemerge(lines))))
    if g.is_empty:
        continue
    name = tags.get("name", "?")
    if tags.get("admin_level") == "8":
        mah[name.replace(" Mahallesi", "")] = g
    elif tags.get("admin_level") == "6":
        ilce[name] = g

json.dump({k: mapping(v) for k, v in mah.items()}, open(os.path.join(HERE, "data", "mah.json"), "w"))
json.dump({k: mapping(v) for k, v in ilce.items()}, open(os.path.join(HERE, "data", "ilce.json"), "w"))

k = 111000 * 111000 * cos(radians(37.87))
for n, g in sorted(mah.items(), key=lambda x: x[1].centroid.x):
    c = g.centroid
    print(f"{n:22s} {g.geom_type:12s} area={g.area * k / 1e6:7.2f}km2 c=({c.y:.4f},{c.x:.4f})")
U = unary_union(list(mah.values()))
print("union", U.geom_type, round(U.area * k / 1e6, 2), U.bounds)
print("ilce", sorted(ilce))
