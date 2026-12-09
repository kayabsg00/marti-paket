import json
from shapely.geometry import shape, Point, LineString, Polygon, mapping, MultiPolygon
from shapely.ops import unary_union, voronoi_diagram
from shapely import set_precision
mah={k:shape(v) for k,v in json.load(open('mah.json')).items()}
R={
 "Akkent / Çünür":["Akkent"],
 "Ayazmana (Merkez)":["Ayazmana"],
 "Batıkent - Gökkube - Fuar":["Batıkent","Binbirevler","Işıkkent"],
 "Çünür / SDÜ":[],
 "Davraz - Yazısöğüt":["Davraz"],
 "Fatih":["Fatih"],
 "Gökçay - Yenice":["Doğancı","Keçeci","Emre"],
 "Gökçay / Panaroma":["Dere"],
 "Gülevler":["Gülevler"],
 "Halıkent":["Halıkent"],
 "Hanife Sultan":["Halife Sultan","Gülcü"],
 "Merkez":["Gülistan","Yedişehitler","Hızırbey","Bağlar","Bahçelievler","Yayla","Pirimehmet","Turan","Çelebiler","Kurtuluş","Kutlubey","Sülübey","İstiklal","Gazikemal","İskender","Kepeci","Hisar","Sermet","Karaağaç"],
 "Sidre / Ayazmana":["Sidre"],
 "Tönge":["Mehmet Tönge"],
 "Vatan":["Vatan"],
 "Yenice":["Yenice"],
 "Yeniyüzyıl / Yeni Sanayii":["Yeni Yüzyıl","Sanayi","Anadolu","Modernevler"],
 "Zafer":["Zafer","Muzaffer Türkeş"],
}
used=sum(R.values(),[]); assert len(used)==len(set(used))
left=set(mah)-set(used); print('unassigned',left)  # expect Çünür
geo={k:unary_union([mah[m] for m in v]) if v else None for k,v in R.items()}
# split Çünür: Voronoi between SDÜ campus and Akkent seeds
cun=mah['Çünür']
sdu=Point(30.532,37.830); akk=Point(30.581,37.823)
mid=Point((sdu.x+akk.x)/2,(sdu.y+akk.y)/2)
dx,dy=akk.x-sdu.x,akk.y-sdu.y
# half-plane closer to Akkent
import math
nx,ny=-dy,dx; L=1
p1=(mid.x+nx*L/ (math.hypot(nx,ny)), mid.y+ny*L/math.hypot(nx,ny)); p2=(mid.x-nx*L/math.hypot(nx,ny), mid.y-ny*L/math.hypot(nx,ny))
ux,uy=dx/math.hypot(dx,dy),dy/math.hypot(dx,dy)
half=Polygon([p1,p2,(p2[0]+ux,p2[1]+uy),(p1[0]+ux,p1[1]+uy)])
geo["Akkent / Çünür"]=unary_union([geo["Akkent / Çünür"],cun.intersection(half)])
geo["Çünür / SDÜ"]=cun.difference(half)
# Davraz - Yazısöğüt: extend east to Yazısöğüt village (approximation)
yz=Point(30.6032,37.7769)
ext=unary_union([geo["Davraz - Yazısöğüt"],yz.buffer(0.006)]).convex_hull
others=unary_union([g for k,g in geo.items() if k!="Davraz - Yazısöğüt"])
geo["Davraz - Yazısöğüt"]=unary_union([geo["Davraz - Yazısöğüt"],ext.difference(others)])
# clean slivers
feats=[]
for i,(k,g) in enumerate(geo.items()):
    g=g.buffer(0.00002).buffer(-0.00002).simplify(0.00003)
    if g.geom_type=='MultiPolygon':
        g=MultiPolygon([p for p in g.geoms if p.area>1e-7])
        if len(g.geoms)==1: g=g.geoms[0]
    g=set_precision(g,1e-5)
    lp=g.representative_point()
    # label point: polylabel-ish
    from shapely.ops import polylabel
    big=max(g.geoms,key=lambda p:p.area) if g.geom_type=='MultiPolygon' else g
    lp=polylabel(big,0.0001)
    if k=='Çünür / SDÜ': lp=Point(30.531,37.836)
    feats.append({"type":"Feature","properties":{"name":k,"id":i,"lx":round(lp.x,5),"ly":round(lp.y,5),"mah":R[k] + (["Çünür (kısmi)"] if k in("Akkent / Çünür","Çünür / SDÜ") else [])},"geometry":mapping(g)})
    print(k,g.geom_type,round(g.area*1e4,2))
# overlap check
gs=[shape(f['geometry']) for f in feats]
ov=sum(gs[i].intersection(gs[j]).area for i in range(len(gs)) for j in range(i+1,len(gs)))
print('overlap area', ov)
json.dump({"type":"FeatureCollection","features":feats},open('out/regions.geojson','w'),ensure_ascii=False,separators=(',',':'))
# roads
d=json.load(open('roads.json'))
cls={'motorway':0,'trunk':0,'motorway_link':1,'trunk_link':1,'primary':1,'primary_link':2,'secondary':2,'secondary_link':2,'tertiary':3,'tertiary_link':3,'unclassified':4,'residential':4,'living_street':4}
out={"r":[[],[],[],[],[]],"w":[],"l":[]}
def enc(coords):
    a=[];px=py=0
    for x,y in coords:
        X,Y=round(x*1e5),round(y*1e5); a+= [X-px,Y-py]; px,py=X,Y
    return a
for e in d['elements']:
    t=e['tags']; c=[(p['lon'],p['lat']) for p in e.get('geometry',[])]
    if len(c)<2: continue
    if t.get('highway') in cls:
        ls=LineString(c).simplify(0.00003); out['r'][cls[t['highway']]].append(enc(ls.coords))
    elif t.get('natural')=='water' and len(c)>3:
        out['w'].append(enc(Polygon(c).simplify(0.00003).exterior.coords))
    elif t.get('waterway'):
        out['l'].append(enc(LineString(c).simplify(0.00003).coords))
json.dump(out,open('out/roads.json','w'),separators=(',',':'))
