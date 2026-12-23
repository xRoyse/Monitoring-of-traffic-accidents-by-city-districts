"""Обзор Волгоградской области из региональной выгрузки OSM, без загрузки тайлов.
Запуск из корня: uv run --python 3.12 --with osmium --with pillow --with shapely
python frontend/scripts/prepare-basemap.py путь-к-файлу.osm.pbf
Нужен Windows со шрифтами Arial. Архив распаковывает только сборка Docker.
"""
import gzip
import io
import json
import math
import sys
import tarfile
from collections import defaultdict
from pathlib import Path

import osmium as osm
import shapely
import shapely.geometry
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1]
roads = {"motorway": 6, "trunk": 6, "primary": 6, "secondary": 8, "tertiary": 9,
         "unclassified": 11, "residential": 11, "living_street": 12, "service": 12}
places = {"city": 6, "town": 7, "village": 9, "hamlet": 11}
items = []
names = []
factory = osm.geom.WKBFactory()


def project(lon, lat):
    """Мировые координаты Web Mercator в долях ширины карты."""
    return ((lon + 180) / 360, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2)


def add(level, kind, geometry):
    if not geometry.is_empty:
        items.append((level, kind, geometry))


# Крупные водоёмы часто разбиты на несколько линий, поэтому собираем отношения.
processor = osm.FileProcessor(sys.argv[1]).with_locations().with_areas()
for obj in processor:
    t = obj.tags
    if obj.is_node():
        if t.get("place") in places and t.get("name"):
            names.append((places[t["place"]], t["name"], *project(obj.location.lon, obj.location.lat)))
        continue
    try:
        if obj.is_way():
            road = t.get("highway")
            if road in roads or t.get("waterway") in ("river", "canal"):
                line = shapely.from_wkb(factory.create_linestring(obj))
                if road in roads:
                    add(roads[road], 4 if roads[road] <= 8 else 3 if roads[road] == 9 else 2, line)
                else:
                    add(6, 1, line)
        elif obj.is_area():
            water = t.get("natural") == "water" or t.get("waterway") == "riverbank"
            if water or t.get("landuse") in ("forest", "residential") or t.get("natural") == "wood":
                geometry = shapely.from_wkb(factory.create_multipolygon(obj))
                for poly in geometry.geoms:
                    if poly.area > 0.000002:
                        add(6 if water else 8, 0 if water else -2 if t.get("landuse") == "residential" else -1, poly)
    except (RuntimeError, osm.InvalidLocationError):
        # Неполные объекты на границе выгрузки не имеют всех узлов.
        continue

with gzip.open(root / "src/atlas.bin") as f:
    for area in json.load(f)["areas"]:
        if area["level"] == "municipal":
            for edge in shapely.get_parts(shapely.geometry.shape(area["geometry"]).boundary):
                add(6, 5, edge)
print(len(items), len(names), flush=True)
items.sort(key=lambda i: i[1])
names.sort()
palette = ["#a6d8ec", "#80bfdf", "#ffffff", "#fffef9", "#f7c486", "#bfc9be"]
paper = "#f4f3ec"
fonts = {k: ImageFont.truetype("arialbd.ttf" if k <= 7 else "arial.ttf", size)
         for k, size in [(6, 16), (7, 14), (9, 12), (11, 11)]}


def render(archive, z):
    """Рисуем блоками с общим набором подписей и полями для стыковки соседних тайлов."""
    size = 256 * 2 ** z
    x0, y0 = (int(c * 2 ** z) for c in project(41.1, 51.3))
    x1, y1 = (int(c * 2 ** z) for c in project(47.5, 47.4))
    blocks = defaultdict(list)
    labels = defaultdict(list)
    taken = []
    step = 5
    scale = 2
    side = step * 256
    # На телефоне вся область помещается только на уровнях 4 и 5.
    # Берём те же дороги, водоёмы и границы, что и на уровне 6.
    for level, name, x, y in names:
        if z < level:
            continue
        x, y = round(x * size), round(y * size)
        w = fonts[level].getlength(name) / 2 + 5
        if any(abs(x - a) < w + c and abs(y - b) < 21 for a, b, c in taken):
            continue
        taken.append((x, y, w))
        for i in range(math.floor((x-w)/side), math.floor((x+w)/side)+1):
            for j in range((y-14)//side, (y+14)//side+1):
                labels[i, j].append((level, name, x, y))
    for level, kind, geom in items:
        if level > max(z, 6) or (kind == 5 and z > 9):
            continue
        left, bottom, right, top = geom.bounds
        a, b = project(left, top)
        c, d = project(right, bottom)
        if max(c-a, d-b)*size < 0.6:
            continue
        simple = geom.simplify(110 / size, preserve_topology=False)
        for part in shapely.get_parts(simple):
            if part.is_empty:
                continue
            rings = [part.exterior, *part.interiors] if part.geom_type == "Polygon" else [part]
            paths = [[(round(px*size*scale), round(py*size*scale)) for px, py in
                      (project(*p) for p in ring.coords)] for ring in rings]
            for i in range(int((a*size-4)//side), int((c*size+4)//side)+1):
                for j in range(int((b*size-4)//side), int((d*size+4)//side)+1):
                    blocks[i, j].append((kind, paths))
    for i in range(x0//step, x1//step+1):
        for j in range(y0//step, y1//step+1):
            img = Image.new("RGB", (side*scale, side*scale), paper)
            draw = ImageDraw.Draw(img)
            for kind, paths in blocks[i, j]:
                for index, path in enumerate(paths):
                    pts = [(x-i*side*scale, y-j*side*scale) for x, y in path]
                    if kind <= 0:
                        color = {-2: "#e5e3db", -1: "#cee3bf", 0: palette[0]}[kind]
                        draw.polygon(pts, fill=paper if index else color)
                    else:
                        width = {1: 2, 2: 2, 3: 3, 4: 3 if z < 10 else 5, 5: 1}[kind]
                        draw.line(pts, palette[kind], width=width)
            img = img.resize((side, side), Image.Resampling.LANCZOS)
            draw = ImageDraw.Draw(img)
            for level, name, x, y in labels[i, j]:
                draw.text((x-i*side, y-j*side), name, font=fonts[level], anchor="mm",
                          fill="#354354", stroke_width=2, stroke_fill="#ffffff")
            for tx in range(max(x0, i*step), min(x1+1, (i+1)*step)):
                for ty in range(max(y0, j*step), min(y1+1, (j+1)*step)):
                    x, y = tx%step*256, ty%step*256
                    buf = io.BytesIO()
                    img.crop((x,y,x+256,y+256)).save(buf, "WEBP", quality=86, method=2)
                    info = tarfile.TarInfo(f"{z}/{tx}/{ty}.webp")
                    info.size = buf.tell()
                    buf.seek(0)
                    archive.addfile(info, buf)
    print(z, flush=True)


with tarfile.open(root.parent / "deploy/basemap.tar.gz", "w:gz", compresslevel=3) as archive:
    for zoom in range(4, 13):
        render(archive, zoom)
