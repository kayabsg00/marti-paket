import json
from shapely.geometry import LineString, Point, mapping, shape
from shapely.ops import linemerge, polygonize, unary_union
d=json.load(open('adm.json'))
mah={}
for e in d['elements']:
    if e['type']!='relation' or e['tags'].get('admin_level')!='8': continue
    lines=[LineString([(p['lon'],p['lat']) for p in m['geometry']]) for m in e['members'] if m['type']=='way' and 'geometry' in m]
    polys=list(polygonize(linemerge(lines)))
    g=unary_union(polys)
    mah[e['tags']['name'].replace(' Mahallesi','')]=g
json.dump({k:mapping(v) for k,v in mah.items()},open('mah.json','w'))
from math import cos,radians
k=111000*111000*cos(radians(37.77))
for n,g in sorted(mah.items(), key=lambda x:x[1].centroid.x):
    c=g.centroid; print(f"{n:18s} {g.geom_type:12s} area={g.area*k/1e6:6.2f}km2 c=({c.y:.4f},{c.x:.4f}) b={[round(x,3) for x in g.bounds]}")
U=unary_union(list(mah.values())); print('union',U.geom_type,U.area*k/1e6, U.bounds)
for e in d['elements']:
    if e['type']=='node':
        p=Point(e['lon'],e['lat']); inn=[n for n,g in mah.items() if g.contains(p)]
        print('  node',e['tags']['name'],'->',inn)
