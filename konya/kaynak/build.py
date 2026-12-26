#!/usr/bin/env python3
"""Merge Konya OSM mahalle into GTA-style regions and pack roads."""
import json, os, re
from math import cos, radians, sqrt
from shapely.geometry import shape, Point, LineString, Polygon, mapping, MultiPolygon, box
from shapely.ops import unary_union, polylabel
from shapely import set_precision

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..")
mah = {k: shape(v) for k, v in json.load(open(os.path.join(HERE, "data", "mah.json"))).items()}
ilce = {k: shape(v) for k, v in json.load(open(os.path.join(HERE, "data", "ilce.json"))).items()}

# Urban window matching the requested Konya screenshot:
# ring road + campus / Bosna / Yazır / Sancak / Otogar north,
# Bilim Merkezi and Türk Yıldızları along Ankara Yolu,
# Sille / Hocacihan west, Tatlıcak east, Meram south.
# The box is only a safety cap; large rural mahalle are clipped to the
# urban envelope so the map edge follows neighbourhood borders.
CLIP = box(32.400, 37.822, 32.610, 38.038)
HUGE = {"Fevziçakmak", "Tatlıcak", "Büyükkayacık", "İstiklal", "Karaaslan", "Sille", "Köyceğiz", "Durunday", "Harmancık"}

# 21 balanced regions. Tiny central mahalle are grouped so labels stay readable.
R = {
    "Bosna Hersek / Kampüs": ["Akademi", "Bosna Hersek"],
    "Beyhekim": ["Beyhekim"],
    "Yazır": ["Yazır", "Selahaddini Eyyubi"],
    "Sancak / Kosova": ["Sancak", "Kosova"],
    "Bilim Merkezi / Yıldızlar": ["Büyükkayacık"],
    "Sille / Parsana": ["Sille", "Sille Ak", "Parsana"],
    "Hocacihan": ["Hocacihan", "Hanaybaşı", "Erenköy", "Akşemsettin"],
    "Binkonut / Otogar": ["Binkonutlar", "Şeyh Şamil", "Malazgirt", "Cumhuriyet", "Dumlupınar", "Buhara"],
    "Aydınlıkevler": ["Aydınlıkevler", "Sakarya", "Fatih", "Bedir", "Hüsamettin Çelebi", "Mehmet Akif", "Horozluhan"],
    "Nalçacı / Ferhuniye": ["Feritpaşa", "Nişantaş", "Işıklar", "Hacıkaymak", "Kılınçarslan", "Esenler", "Akıncılar", "Musalla Bağları", "Kalenderhane", "Şeker", "Selçuk"],
    "Alaaddin / Zafer": ["İhsaniye", "Sahibata", "Ferhuniye", "Şemsitebrizi", "Sultan Mesud"],
    "Mevlana": ["Aziziye", "Nakipoğlu", "Keçeciler", "Sarıyakup", "Çaybaşı", "Hacıveyiszade", "Çimenlik"],
    "Karatay Merkez": ["İşgalaman", "Sedirler", "Yediler", "Araplar", "Ulubatlıhasan", "Erenler", "Emirgazi", "Fetih"],
    "Fevzi Çakmak / Sanayi": ["Fevziçakmak"],
    "Tatlıcak": ["Tatlıcak", "Akabe", "İstiklal"],
    "Havzan / Melikşah": ["Havzan", "Melikşah", "Ateşbaz Veli", "Aşkan"],
    "Meram Yeni Yol": ["Yaka", "Alavardı", "Köyceğiz", "Ayanbey", "Durunday"],
    "Meram Eski Yol / Bağlar": ["Yenişehir", "Osman Gazi", "Kovanağzı", "Harmancık", "Aydoğdu", "Hadimi", "Uluğbey", "Alpaslan"],
    "Konevi / Aymanas": ["Konevi", "Aymanas", "Pirebi", "Uluırmak", "Uzunharmanlar"],
    "Lalebahçe": ["Lalebahçe"],
    "Karatay / Selimsultan": ["Selimsultan", "Hamzaoğlu", "Mengene", "Kumköprü", "Gaziosmanpaşa", "Karaaslan"],
}

# Keep labels on the named core even when a region also covers neighbouring mahalle.
LABELS = {
    "Bosna Hersek / Kampüs": (32.512, 38.012),
    "Beyhekim": (32.495, 37.987),
    "Yazır": (32.503, 37.964),
    "Sancak / Kosova": (32.534, 37.962),
    "Bilim Merkezi / Yıldızlar": (32.575, 37.978),
    "Sille / Parsana": (32.430, 37.930),
    "Hocacihan": (32.445, 37.895),
    "Binkonut / Otogar": (32.508, 37.940),
    "Aydınlıkevler": (32.490, 37.905),
    "Nalçacı / Ferhuniye": (32.480, 37.883),
    "Alaaddin / Zafer": (32.489, 37.8685),
    "Mevlana": (32.518, 37.869),
    "Karatay Merkez": (32.528, 37.890),
    "Fevzi Çakmak / Sanayi": (32.545, 37.912),
    "Tatlıcak": (32.575, 37.868),
    "Havzan / Melikşah": (32.472, 37.860),
    "Meram Yeni Yol": (32.424, 37.858),
    "Meram Eski Yol / Bağlar": (32.470, 37.845),
    "Konevi / Aymanas": (32.490, 37.858),
    "Lalebahçe": (32.441, 37.836),
    "Karatay / Selimsultan": (32.528, 37.845),
}

used = sum(R.values(), [])
assert len(used) == len(set(used)), "duplicate mahalle assignment"
missing = [m for m in used if m not in mah]
assert not missing, missing

k_area = 111000 * 111000 * cos(radians(37.87))

core = unary_union([mah[m] for m in used if m not in HUGE])
ENVELOPE = unary_union([
    core.buffer(0.016),
    Point(32.575, 37.972).buffer(0.038),  # Ankara Yolu: Yıldızlar + Bilim Merkezi
    Point(32.418, 37.928).buffer(0.020),  # Sille
    Point(32.575, 37.876).buffer(0.018),  # Tatlıcak
    Point(32.510, 38.023).buffer(0.014),  # Kampüs
]).intersection(CLIP)

def piece(name):
    g = mah[name]
    if name in HUGE:
        g = g.intersection(ENVELOPE)
    return g.intersection(CLIP)

geo = {}
for name, members in R.items():
    g = unary_union([piece(m) for m in members])
    if g.is_empty:
        raise SystemExit(f"empty region {name}")
    geo[name] = g

def shared_border(a, b):
    inter = a.boundary.intersection(b.boundary)
    return 0.0 if inter.is_empty else inter.length

# Fill only true OSM holes: land inside the three central districts that no
# mahalle polygon covers. Excluded rural mahalle stay outside the map.
urban = unary_union([ilce[n] for n in ("Selçuklu", "Meram", "Karatay")]).intersection(CLIP)
all_mah = unary_union(list(mah.values()))
gaps = urban.difference(all_mah)
gap_parts = []
if not gaps.is_empty:
    gap_parts = list(gaps.geoms) if gaps.geom_type == "MultiPolygon" else [gaps]
for part in sorted(gap_parts, key=lambda p: -p.area):
    if part.area * k_area / 1e6 < 0.01:
        continue
    c = part.representative_point()
    # North-west OSM hole sits above Sille; keep Yazır from stretching across it.
    if c.x < 32.45 and c.y > 37.94 and "Sille / Parsana" in geo:
        nearest = "Sille / Parsana"
    else:
        nearest = max(geo, key=lambda n: (shared_border(geo[n], part), -geo[n].distance(part)))
    geo[nearest] = unary_union([geo[nearest], part])
    print(f"gap {part.area * k_area / 1e6:.2f}km2 -> {nearest}")

cleaned = {}
for name, g in geo.items():
    g = g.buffer(0.00002).buffer(-0.00002).intersection(CLIP)
    if g.is_empty:
        continue
    cleaned[name] = g
geo = cleaned

names = list(geo)
for i, a in enumerate(names):
    for b in names[i + 1 :]:
        ov = geo[a].intersection(geo[b])
        if ov.is_empty or ov.area == 0:
            continue
        if geo[a].area <= geo[b].area:
            geo[b] = geo[b].difference(geo[a])
        else:
            geo[a] = geo[a].difference(geo[b])

feats = []
for i, (name, g) in enumerate(geo.items()):
    g = g.simplify(0.00003)
    if g.geom_type == "MultiPolygon":
        g = MultiPolygon([p for p in g.geoms if p.area > 1e-7])
        if len(g.geoms) == 1:
            g = g.geoms[0]
    elif g.geom_type == "GeometryCollection":
        polys = [p for p in g.geoms if p.geom_type in ("Polygon", "MultiPolygon")]
        g = unary_union(polys)
    g = set_precision(g, 1e-5)
    if g.geom_type == "MultiPolygon":
        g = MultiPolygon([p for p in g.geoms if p.area * k_area / 1e6 > 0.8])
        if len(g.geoms) == 1:
            g = g.geoms[0]
        elif len(g.geoms) == 0:
            raise SystemExit(f"region vanished {name}")
    big = max(g.geoms, key=lambda p: p.area) if g.geom_type == "MultiPolygon" else g
    if name in LABELS:
        cand = Point(*LABELS[name])
        lp = cand if big.contains(cand) or g.contains(cand) else polylabel(big, 0.0001)
    else:
        lp = polylabel(big, 0.0001)
    feats.append({
        "type": "Feature",
        "properties": {
            "name": name,
            "id": i,
            "lx": round(lp.x, 5),
            "ly": round(lp.y, 5),
            "mah": R[name],
        },
        "geometry": mapping(g),
    })
    print(f"{name:28s} {g.geom_type:12s} {g.area * k_area / 1e6:6.2f}km2 label=({lp.y:.4f},{lp.x:.4f})")

# Final overlap cleanup after simplify/precision.
geoms = [shape(f["geometry"]) for f in feats]
for i in range(len(geoms)):
    for j in range(i + 1, len(geoms)):
        ovp = geoms[i].intersection(geoms[j])
        if ovp.is_empty or ovp.area == 0:
            continue
        if geoms[i].area <= geoms[j].area:
            geoms[j] = geoms[j].difference(geoms[i])
        else:
            geoms[i] = geoms[i].difference(geoms[j])
for f, g in zip(feats, geoms):
    if g.geom_type == "MultiPolygon":
        g = MultiPolygon([p for p in g.geoms if p.area * k_area / 1e6 > 0.8])
        if len(g.geoms) == 1:
            g = g.geoms[0]
    f["geometry"] = mapping(g)

def split_name(n):
    m = re.match(r"^(.*?)\s([\/\-])\s(.*)$", n)
    return [m.group(1) + " " + m.group(2), m.group(3)] if m else [n]

def text_w(t, fs):
    return sum(0.62 if (c.isupper() or c in "/-") else 0.50 for c in t) * fs

def place_labels(feats):
    """Nudge labels so the default Konya view keeps names readable and apart."""
    lat0, lon0 = 37.875, 32.500
    kx = 111320 * cos(radians(lat0))
    ky = 110574
    def proj(lon, lat):
        return ((lon - lon0) * kx, -(lat - lat0) * ky)
    views = [
        (0.038, 390, 844, proj(32.4935, 37.8716)),
        (0.038, 1000, 700, proj(32.4935, 37.8716)),
        (0.030, 1000, 700, proj(32.500, 37.910)),
        (0.018, 1000, 700, proj(32.505, 37.925)),
    ]
    items = []
    for f in feats:
        g = shape(f["geometry"])
        # area in m^2, matching the app's projected shoelace
        geom = f["geometry"]
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        a = 0.0
        for poly in polys:
            o = [proj(c[0], c[1]) for c in poly[0]]
            for k in range(len(o) - 1):
                a += o[k][0] * o[k + 1][1] - o[k + 1][0] * o[k][1]
        items.append({"f": f, "g": g, "area": abs(a / 2)})
    placed = [[] for _ in views]
    for it in sorted(items, key=lambda x: -x["area"]):
        g = it["g"]
        name = it["f"]["properties"]["name"]
        pref = (it["f"]["properties"]["lx"], it["f"]["properties"]["ly"])
        minx, miny, maxx, maxy = g.bounds
        cands = [pref]
        for i in range(11):
            for j in range(11):
                lon = minx + (maxx - minx) * (i + 0.5) / 11
                lat = miny + (maxy - miny) * (j + 0.5) / 11
                if g.contains(Point(lon, lat)):
                    cands.append((lon, lat))
        best = None
        for lon, lat in cands:
            boxes = []
            ok = True
            lab = proj(lon, lat)
            for vi, (s, w, h, me) in enumerate(views):
                sx = (lab[0] - me[0]) * s + w / 2
                sy = (lab[1] - me[1]) * s + h / 2
                span = sqrt(it["area"]) * s
                if span < 34 or sx < -150 or sx > w + 150 or sy < -40 or sy > h + 40:
                    boxes.append(None)
                    continue
                fs = max(11, min(26, span / 5.5))
                lines = split_name(name) if text_w(name, fs) > min(span * 1.1, w - 24) else [name]
                bw = max(text_w(t, fs) for t in lines) + 6
                bh = len(lines) * fs * 1.05 + 2
                box = [sx - bw / 2, sy - bh / 2, sx + bw / 2, sy + bh / 2]
                if any(not (box[2] < b[0] or box[0] > b[2] or box[3] < b[1] or box[1] > b[3]) for b in placed[vi]):
                    ok = False
                    break
                boxes.append(box)
            if not ok:
                continue
            dist = (lon - pref[0]) ** 2 + (lat - pref[1]) ** 2
            if best is None or dist < best[0]:
                best = (dist, lon, lat, boxes)
        if best is None:
            print("label fallback", name)
            lon, lat = pref
            boxes = [None] * len(views)
        else:
            lon, lat, boxes = best[1], best[2], best[3]
        it["f"]["properties"]["lx"] = round(lon, 5)
        it["f"]["properties"]["ly"] = round(lat, 5)
        for vi, box in enumerate(boxes):
            if box:
                placed[vi].append(box)
        if abs(lon - pref[0]) > 1e-5 or abs(lat - pref[1]) > 1e-5:
            print(f"label move {name} -> ({lat:.4f},{lon:.4f})")

place_labels(feats)

gs = [shape(f["geometry"]) for f in feats]
ov = sum(gs[i].intersection(gs[j]).area for i in range(len(gs)) for j in range(i + 1, len(gs)))
print("regions", len(feats), "overlap area", ov)
U = unary_union(gs)
print("union bounds", [round(x, 4) for x in U.bounds], "area", round(U.area * k_area / 1e6, 2))
print("uncovered urban holes", round(urban.difference(U).area * k_area / 1e6, 3), "km2")
MAP = U.buffer(0.0015)

landmarks = {
    "Alaaddin": (32.4935, 37.8716),
    "Mevlana": (32.5066, 37.8706),
    "Zafer": (32.4902, 37.8722),
    "Otogar": (32.5125, 37.9480),
    "Bilim": (32.5940, 37.9873),
    "Kampus": (32.510, 38.023),
    "Sille": (32.418, 37.928),
    "Tatlıcak": (32.580, 37.876),
    "Yıldız": (32.558, 37.955),
    "Nalçacı": (32.4935, 37.887),
}
for lm, (lon, lat) in landmarks.items():
    p = Point(lon, lat)
    hit = [f["properties"]["name"] for f in feats if shape(f["geometry"]).contains(p) or shape(f["geometry"]).distance(p) < 2e-4]
    print("landmark", lm, hit)

os.makedirs(OUT, exist_ok=True)
json.dump({"type": "FeatureCollection", "features": feats}, open(os.path.join(OUT, "regions.geojson"), "w"), ensure_ascii=False, separators=(",", ":"))

d = json.load(open(os.path.join(HERE, "data", "roads-raw.json")))
cls = {
    "motorway": 0, "trunk": 0,
    "motorway_link": 1, "trunk_link": 1, "primary": 1,
    "primary_link": 2, "secondary": 2, "secondary_link": 2,
    "tertiary": 3, "tertiary_link": 3,
    "unclassified": 4, "residential": 4, "living_street": 4,
}
out = {"r": [[], [], [], [], []], "w": [], "l": []}

def enc(coords):
    a = []
    px = py = 0
    for x, y in coords:
        X, Y = round(x * 1e5), round(y * 1e5)
        a += [X - px, Y - py]
        px, py = X, Y
    return a

for e in d["elements"]:
    t = e.get("tags", {})
    c = [(p["lon"], p["lat"]) for p in e.get("geometry", [])]
    if len(c) < 2:
        continue
    if t.get("highway") in cls:
        ls = LineString(c).intersection(MAP)
        if ls.is_empty:
            continue
        parts = [ls] if ls.geom_type == "LineString" else list(getattr(ls, "geoms", []))
        for part in parts:
            if part.geom_type != "LineString" or len(part.coords) < 2:
                continue
            simp = part.simplify(0.00003)
            if len(simp.coords) >= 2:
                out["r"][cls[t["highway"]]].append(enc(simp.coords))
    elif t.get("natural") == "water" and len(c) > 3:
        poly = Polygon(c).intersection(MAP)
        if poly.is_empty:
            continue
        geoms = [poly] if poly.geom_type == "Polygon" else [p for p in getattr(poly, "geoms", []) if p.geom_type == "Polygon"]
        for p in geoms:
            if p.area > 1e-8:
                out["w"].append(enc(p.simplify(0.00003).exterior.coords))
    elif t.get("waterway"):
        ls = LineString(c).intersection(MAP)
        if ls.is_empty:
            continue
        parts = [ls] if ls.geom_type == "LineString" else [p for p in getattr(ls, "geoms", []) if p.geom_type == "LineString"]
        for part in parts:
            if len(part.coords) >= 2:
                out["l"].append(enc(part.simplify(0.00003).coords))

json.dump(out, open(os.path.join(OUT, "roads.json"), "w"), separators=(",", ":"))
print("roads", [len(x) for x in out["r"]], "water", len(out["w"]), "rivers", len(out["l"]))
print("roads.json bytes", os.path.getsize(os.path.join(OUT, "roads.json")))
