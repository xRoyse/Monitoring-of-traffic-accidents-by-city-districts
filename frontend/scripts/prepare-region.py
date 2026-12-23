"""Региональные подложки из локального OSM PBF. Запуск из корня проекта:
uv run --python 3.12 --with osmium --with shapely python frontend/scripts/prepare-region.py vo.osm.pbf
"""

import gzip
import json
import math
import re
import sqlite3
import struct
import sys
import tempfile
from collections import Counter
from pathlib import Path

import osmium as osm
import shapely
import shapely.geometry

TARGET = Path(__file__).resolve().parents[1] / "src" / "region.bin"
WORLD = 1 << 29
# Масштаб сетки данных, максимальный масштаб экрана (тайл 512 px).
GRIDS = [(2, 6), (6, 9), (9, 12), (11, 14), (13, 19)]
ROADS = {
    "motorway": ("trunk", 4),
    "trunk": ("trunk", 4),
    "primary": ("primary", 4),
    "secondary": ("secondary", 7),
    "tertiary": ("tertiary", 9),
    "residential": ("street", 11),
    "living_street": ("street", 12),
    "unclassified": ("street", 11),
    "service": ("drive", 13),
    "pedestrian": ("walk", 13),
    "footway": ("walk", 15),
    "cycleway": ("walk", 15),
    "track": ("track", 13),
}
PLACES = {
    "city": 4,
    "town": 6,
    "village": 8,
    "hamlet": 10,
    "suburb": 11,
    "neighbourhood": 13,
}
FACTORY = osm.geom.WKBFactory()
counts = Counter()


def project(lon, lat):
    """Целочисленные координаты Web Mercator с точностью лучше пикселя на z19."""
    return (
        round((lon + 180) * WORLD / 360),
        round((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) * WORLD / 2),
    )


def russian(tags):
    """Не подменяем русскую подпись транслитерацией или иноязычным вариантом."""
    text = (tags.get("name:ru") or tags.get("name") or "").strip()
    if not re.search("[А-Яа-яЁё]", text) or re.search("[A-Za-zІіЇїЄєҐґ]", text):
        return ""
    return text[:85]


def emit(db, kind, z, title, paths):
    """Разбивает геометрию по сетке с запасом на текст и штрихи у границ тайлов.

    Каждая запись содержит класс, минимальный масштаб, подпись и пути.
    Первая линия полигона – внешний контур, остальные – отверстия.
    """
    left, top = map(min, zip(*paths[0]))
    right, bottom = map(max, zip(*paths[0]))
    point = len(paths[0]) == 1
    counts[kind] += 1
    geom = None
    for level, highest in GRIDS:
        if highest < z or (kind in {"region", "municipal"} and highest > 9):
            continue
        size = WORLD >> level
        pad = size // (7 if title and kind != "building" else 50)
        step = WORLD >> (highest + 9)
        # На обзорных масштабах не передаём микрополигоны меньше нескольких пикселей.
        pixels = 4 if kind in {"park", "blocks", "industrial", "water"} else 0.5
        if not point and max(right - left, bottom - top) < step * pixels:
            continue
        if not point and (
            len(paths[0]) > 12 or right - left > size or bottom - top > size
        ):
            if geom is None:
                geom = (
                    shapely.Polygon(paths[0], paths[1:])
                    if kind in {"water", "park", "blocks", "industrial", "building"}
                    else shapely.LineString(paths[0])
                )
            simple = (
                geom
                if highest == 19
                else geom.simplify(step / 2, preserve_topology=False)
            )
            if simple.is_empty:
                continue
        else:
            simple = None
        for x in range((left - pad) // size, (right + pad) // size + 1):
            for y in range((top - pad) // size, (bottom + pad) // size + 1):
                cell = f"{level}/{x}/{y}"
                if simple is None:
                    insert(db, cell, kind, z, title, paths, step)
                    continue
                clip = shapely.clip_by_rect(
                    simple,
                    x * size - pad,
                    y * size - pad,
                    (x + 1) * size + pad,
                    (y + 1) * size + pad,
                )
                for part in shapely.get_parts(clip):
                    if part.is_empty:
                        continue
                    rings = (
                        [part.exterior, *part.interiors]
                        if part.geom_type == "Polygon"
                        else [part]
                    )
                    reduced = [
                        [(round(a), round(b)) for a, b in r.coords] for r in rings
                    ]
                    insert(db, cell, kind, z, title, reduced, step)


def insert(db, cell, kind, z, title, paths, step):
    # Первый узел абсолютный, затем смещения. Шаг не больше половины пикселя.
    flat = []
    for path in paths:
        ring = []
        last_x = last_y = 0
        for px, py in path:
            x, y = round(px * 2 / step), round(py * 2 / step)
            ring.extend((x - last_x, y - last_y))
            last_x, last_y = x, y
        flat.append(ring)
    data = json.dumps([kind, z, title, flat], ensure_ascii=False, separators=(",", ":"))
    db.execute("INSERT INTO features VALUES (?,?)", (cell, data))


def extract(db, file):
    """В выборку входят только картографические признаки. Данные ДТП не используются."""
    for obj in osm.FileProcessor(file).with_locations().with_areas():
        t = obj.tags
        try:
            if obj.is_node():
                place = t.get("place")
                if place in PLACES and (name := russian(t)):
                    emit(
                        db,
                        place,
                        PLACES[place],
                        name,
                        [[project(obj.location.lon, obj.location.lat)]],
                    )
                elif t.get("highway") in ("traffic_signals", "crossing"):
                    emit(
                        db,
                        "signal" if t["highway"] == "traffic_signals" else "crossing",
                        15,
                        "",
                        [[project(obj.location.lon, obj.location.lat)]],
                    )
                continue
            if obj.is_way():
                road = t.get("highway", "").removesuffix("_link")
                title = ""
                if road in ROADS:
                    kind, z = ROADS[road]
                    ref = t.get("ref", "").split(";")[0]
                    if not re.fullmatch(r"[А-Яа-яЁё0-9 -]{1,14}", ref):
                        ref = ""
                    title = "|".join((russian(t), ref)) if ref else russian(t)
                elif t.get("waterway") in ("river", "canal", "stream"):
                    kind, z, title = (
                        "river",
                        11 if t["waterway"] == "stream" else 3,
                        russian(t),
                    )
                elif t.get("railway") == "rail":
                    kind, z = "rail", 9
                elif "building" in t and t["building"] != "no" and obj.is_closed():
                    kind, z = "building", 15
                    number = t.get("addr:housenumber", "")
                    if re.fullmatch(r"[0-9А-Яа-яЁё ./\\-]{1,12}", number):
                        title = number
                else:
                    continue
                points = [project(p.lon, p.lat) for p in obj.nodes]
                if len(points) >= (4 if kind == "building" else 2):
                    emit(db, kind, z, title, [points])
            elif obj.is_area():
                if t.get("natural") == "water" or t.get("waterway") == "riverbank":
                    kind, z = "water", 3
                elif t.get("landuse") in ("forest", "grass", "orchard", "meadow") or (
                    t.get("natural") in ("wood", "scrub")
                    or t.get("leisure") in ("park", "garden")
                ):
                    kind, z = "park", 7
                elif t.get("landuse") in ("residential", "industrial"):
                    kind, z = (
                        ("blocks" if t["landuse"] == "residential" else "industrial"),
                        7,
                    )
                else:
                    continue
                for poly in shapely.from_wkb(FACTORY.create_multipolygon(obj)).geoms:
                    if poly.is_empty:
                        continue
                    paths = [
                        [project(x, y) for x, y in r.coords]
                        for r in [poly.exterior, *poly.interiors]
                    ]
                    emit(db, kind, z, "", paths)
        except (RuntimeError, osm.InvalidLocationError, shapely.errors.GEOSException):
            counts["incomplete"] += 1
    # На обзорной карте показываем границы из того же атласа, что и в разделе территорий.
    with gzip.open(TARGET.with_name("atlas.bin")) as stream:
        for area in json.load(stream)["areas"]:
            if area["level"] not in {"region", "municipal"}:
                continue
            outline = shapely.geometry.shape(area["geometry"]).boundary
            for line in shapely.get_parts(outline):
                emit(
                    db, area["level"], 3, "", [[project(x, y) for x, y in line.coords]]
                )
    db.commit()


def package(db):
    """Собирает gzip-блоки с байтовым индексом для HTTP Range. Обновляет результат атомарно."""
    db.execute("CREATE INDEX cells ON features(cell)")
    index = {}
    with tempfile.TemporaryFile() as payload:
        for (cell,) in db.execute("SELECT DISTINCT cell FROM features ORDER BY cell"):
            data = ",".join(
                row[0]
                for row in db.execute("SELECT data FROM features WHERE cell=?", (cell,))
            )
            block = gzip.compress(("[" + data + "]").encode(), compresslevel=7, mtime=0)
            index[cell] = (payload.tell(), len(block))
            payload.write(block)
        header = gzip.compress(json.dumps(index).encode(), mtime=0)
        payload.seek(0)
        tmp = TARGET.with_suffix(".bin.new")
        with tmp.open("wb") as stream:
            stream.write(struct.pack("<I", len(header)))
            stream.write(header)
            while chunk := payload.read(1024 * 1024):
                stream.write(chunk)
        tmp.replace(TARGET)
    print(
        "cells",
        len(index),
        "header",
        len(header),
        "largest",
        max(v[1] for v in index.values()),
        "bytes",
        TARGET.stat().st_size,
    )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as work:
        connection = sqlite3.connect(Path(work) / "region.sqlite")
        try:
            connection.execute("CREATE TABLE features (cell TEXT, data TEXT)")
            extract(connection, sys.argv[1])
            print(counts, flush=True)
            package(connection)
        finally:
            connection.close()
