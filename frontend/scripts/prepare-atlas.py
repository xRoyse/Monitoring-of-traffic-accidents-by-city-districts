"""Build the offline administrative atlas. Requires osmium, shapely >= 2.1, pyproj.
python scripts/prepare-atlas.py path/to/volgograd_oblast.osm.pbf path/to/volgograd_oblast.state.txt
Source: https://download.openstreetmap.fr/extracts/russia/southern_federal_district/
© OpenStreetMap contributors, ODbL 1.0.
"""
import osmium as o, shapely as sh, json, sys, gzip, pathlib, pyproj
from shapely.geometry import mapping
from shapely.ops import orient, transform
from datetime import datetime
root = pathlib.Path(__file__).resolve().parents[1]
state = pathlib.Path(sys.argv[2]).read_text().replace(chr(92),'')
timestamp = state.split("timestamp=")[1].splitlines()[0]
datetime.fromisoformat(timestamp)
f=o.geom.WKBFactory()
fp=o.FileProcessor(sys.argv[1]).with_locations().with_areas().with_filter(o.filter.EntityFilter(o.osm.AREA)).with_filter(o.filter.KeyFilter('place','boundary','admin_level','amenity'))
places={'city','town','village','hamlet','isolated_dwelling','locality'}
areas=[]
education={'school':'Школа','kindergarten':'Детский сад','college':'Колледж','university':'Вуз'}
for a in fp:
 t=dict(a.tags)
 campus=t.get('amenity') in education and not t.get('building')
 if not (campus or t.get('place') in places or t.get('boundary')=='administrative'): continue
 if campus and not t.get('name'):t['name']=education[t['amenity']]+' · OSM '+str(a.orig_id())
 if not t.get('name'): continue
 g=sh.from_wkb(f.create_multipolygon(a))
 if len(g.geoms)==1:g=g.geoms[0]
 areas.append(dict(id=('w' if a.from_way() else 'r')+str(a.orig_id()),tags=t,geometry=g))

geom={r['id']:r['geometry'] for r in areas}
reg=geom['r77665']
sh.prepare(reg)
inside=[r for r in areas if reg.covers(r['geometry'].representative_point())]
def lvl(n):
    return [r for r in inside if r['tags'].get('admin_level')==str(n)]
city=geom['r1099982']
districts=[r for r in lvl(9) if city.covers(r['geometry'].representative_point())]
town=[r for r in lvl(8) if 'поселение' in r['tags']['name']]
place=[r for r in inside if r['tags'].get('place') in ('town','city','village','hamlet','isolated_dwelling')]
for parent,parts,n in [(reg,lvl(6),38),(city,districts,8)]:
    shapes=[r['geometry'] for r in parts]
    assert len(shapes)==n and all(g.is_valid for g in shapes)
    assert parent.equals(sh.union_all(shapes)) and abs(sum(g.area for g in shapes)-parent.area)<1e-10
assert len(town)==424
geod=pyproj.Geod(ellps="WGS84")
# Only campus polygons. Nodes and single buildings do not define campus bounds.
campuses=[r for r in inside if r['tags'].get('amenity') in education and not r['tags'].get('building')]
projections={}
for zone in (32637,32638):
    projections[zone]=(pyproj.Transformer.from_crs(4326,zone,always_xy=True).transform,
                       pyproj.Transformer.from_crs(zone,4326,always_xy=True).transform)
def education_zone(g):
    forward,reverse=projections[32637 if g.centroid.x<42 else 32638]
    return transform(reverse,transform(forward,g).buffer(100,quad_segs=16))
result=[]
for level,parts in [('region',lvl(4)),('municipal',lvl(6)),('city',districts),('settlement',town),('locality',place),('education',campuses)]:
    for r in parts:
        g=r['geometry']
        if level=='education':g=education_zone(g)
        assert g.is_valid
        pole=sh.maximum_inscribed_circle(g,tolerance=0.00015).coords[0]
        parent=next((m['tags']['name'] for m in lvl(6) if m['geometry'].covers(sh.Point(pole))),None) if level in ('locality','settlement','education') else None
        km=abs(geod.geometry_area_perimeter(orient(g))[0])/1e6
        result.append(dict(id=r['id'],level=level,name=r['tags']['name'],parent=parent,
                           center=pole,bbox=g.bounds,km=km,geometry=mapping(g)))
    print(level,len(parts),flush=True)
assert len({a['id'] for a in result})==len(result)
blob=json.dumps(dict(timestamp=timestamp,areas=result),ensure_ascii=False,separators=(',',':')).encode()
(root/'src'/'atlas.bin').write_bytes(gzip.compress(blob,mtime=0))
