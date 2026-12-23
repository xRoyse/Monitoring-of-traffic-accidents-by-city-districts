import io
import json
import posixpath
import re
import xml.etree.ElementTree as ET
from datetime import date, datetime, time
from pathlib import Path
from uuid import NAMESPACE_URL, uuid4, uuid5
from zipfile import BadZipFile, ZipFile

from openpyxl import Workbook, load_workbook
from pydantic import ValidationError

from .validation import Layer, Row

MAX_FILE = 15 * 1024 * 1024
MAX_ROWS = 20000
NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def make_layer(name: str, rows: list[Row], color="#165dc0") -> Layer:
    fields = list(dict.fromkeys(k for r in rows for k in r.properties))
    title = next(
        (k for k in ("Название", "Вид ДТП", "name", "title") if k in fields),
        fields[0] if fields else "",
    )
    return Layer(
        id=str(uuid4()),
        name=name[:200] or "Новый слой",
        color=color,
        fields=fields,
        title=title,
        hidden=[],
        body=[k for k in fields if k != title][:6],
        rows=rows,
    )


def scalar(value):
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat(timespec="minutes") if isinstance(value, time) else value.isoformat()
    return value


def xlsx_rows(data: bytes):
    try:
        with ZipFile(io.BytesIO(data)) as archive:
            if sum(i.file_size for i in archive.infolist()) > 100 * 1024 * 1024:
                raise ValueError("Распакованный Excel превышает 100 МБ")
            # Retain raw numeric decimal strings instead of formatting rounded floats.
            workbook = ET.fromstring(archive.read("xl/workbook.xml"))
            first = workbook.find("s:sheets/s:sheet", NS)
            if first is None:
                raise ValueError("В книге Excel нет листов")
            relation = first.get(
                "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
            )
            rels = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
            target = next(r.get("Target") for r in rels if r.get("Id") == relation)
            if not target:
                raise ValueError("В книге Excel отсутствует путь к первому листу")
            path = (
                target.lstrip("/") if target.startswith("/") else posixpath.normpath("xl/" + target)
            )
            raw = {}
            for _, cell in ET.iterparse(io.BytesIO(archive.read(path)), events=["end"]):
                if cell.tag == "{" + NS["s"] + "}c":
                    v = cell.find("s:v", NS)
                    if cell.get("t", "n") == "n" and v is not None:
                        raw[cell.get("r")] = v.text
                    cell.clear()
        book = load_workbook(io.BytesIO(data), read_only=True, data_only=False, keep_links=False)
    except (BadZipFile, KeyError, ET.ParseError, StopIteration, IndexError, OSError) as exc:
        raise ValueError("Файл Excel повреждён или не содержит листов") from exc
    try:
        if not book.worksheets:
            raise ValueError("В книге Excel нет рабочих листов")
        sheet = book.worksheets[0]
        if sheet.max_column and sheet.max_column > 256:
            raise ValueError("В Excel должно быть не больше 256 столбцов")
        if sheet.max_row and sheet.max_row > MAX_ROWS + 50:
            raise ValueError(
                "В Excel слишком много строк: максимум 20 000 записей и 50 строк заголовка"
            )
        headers = None
        count = 0
        for line, cells in enumerate(sheet.iter_rows(), 1):
            values = [str(c.value or "").strip() for c in cells]
            if headers is None:
                if {"Долгота", "Широта"}.issubset(values):
                    headers = [(i, v) for i, v in enumerate(values) if v]
                    names = [v for _, v in headers]
                    if len(names) != len(set(names)):
                        raise ValueError("Повторяются заголовки таблицы")
                if line >= 50 and headers is None:
                    break
                continue
            row = {}
            for i, name in headers:
                cell = cells[i] if i < len(cells) else None
                if cell is not None and cell.data_type == "f":
                    row[name] = {"invalid_formula": True}
                elif cell is not None:
                    row[name] = (
                        raw.get(cell.coordinate, scalar(cell.value))
                        if name in ("Долгота", "Широта") and cell.value is not None
                        else scalar(cell.value)
                    )
                else:
                    row[name] = ""
            if not any(v != "" for v in row.values()):
                continue
            count += 1
            if count > MAX_ROWS:
                raise ValueError("В файле должно быть не больше 20 000 записей")
            yield line, sheet.title, row
        if headers is None:
            raise ValueError("Не найдены обязательные столбцы «Долгота» и «Широта» на первом листе")
    finally:
        book.close()


def parse_file(name: str, data: bytes):
    if len(data) > MAX_FILE:
        raise ValueError("Размер файла превышает 15 МБ")
    extension = Path(name).suffix.lower()
    if extension == ".xlsx":
        records = xlsx_rows(data)
    elif extension in (".json", ".geojson"):
        try:
            payload = json.loads(
                data,
                parse_constant=lambda _: (_ for _ in ()).throw(ValueError("Неконечное число JSON")),
            )
        except (ValueError, UnicodeDecodeError, RecursionError) as exc:
            raise ValueError("Проверьте синтаксис JSON") from exc
        if isinstance(payload, dict) and payload.get("type") == "FeatureCollection":
            payload = payload.get("features")
        if not isinstance(payload, list) or not 1 <= len(payload) <= MAX_ROWS:
            raise ValueError("Ожидается массив JSON или FeatureCollection от 1 до 20 000 записей")
        records = ((i, None, v) for i, v in enumerate(payload, 1))
    else:
        raise ValueError("Выберите XLSX, JSON или GeoJSON")
    rows, errors, duplicates = [], [], 0
    seen = set()
    count = 0
    for line, sheet, raw in records:
        count += 1
        try:
            if not isinstance(raw, dict):
                raise ValueError("Строка должна быть объектом")
            props = raw.get("properties") if raw.get("type") == "Feature" else raw
            if not isinstance(props, dict):
                raise ValueError("Нет атрибутов объекта")
            props = props.copy()
            longitude = props.pop("Долгота", props.pop("longitude", None))
            latitude = props.pop("Широта", props.pop("latitude", None))
            geom = raw.get("geometry")
            source = None
            if geom is None:

                def number(value):
                    if isinstance(value, bool) or not re.fullmatch(
                        r"[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)", str(value).strip()
                    ):
                        raise ValueError("Долгота и широта должны быть десятичными числами")
                    return float(str(value).strip().replace(",", "."))

                geom = {"type": "Point", "coordinates": [number(longitude), number(latitude)]}
                if sheet:
                    source = dict(
                        file=Path(name).name,
                        sheet=sheet,
                        line=line,
                        longitude=str(longitude).strip().replace(",", "."),
                        latitude=str(latitude).strip().replace(",", "."),
                    )
            props.pop("geometry", None)
            row = Row(id=str(uuid4()), geometry=geom, properties=props, source=source)
            identity = json.dumps(
                [row.geometry, row.properties, str(longitude), str(latitude)],
                sort_keys=True,
                ensure_ascii=False,
            )
            if identity in seen:
                duplicates += 1
                continue
            seen.add(identity)
            rows.append(row)
        except (ValueError, TypeError, OverflowError, RecursionError) as exc:
            message = (
                "; ".join(str(e["msg"]).removeprefix("Value error, ") for e in exc.errors())
                if isinstance(exc, ValidationError)
                else str(exc)
            )
            errors.append(f"Строка {line} — {message}")
    if not count:
        raise ValueError("В файле нет записей")
    return {"layer": make_layer(Path(name).stem, rows), "errors": errors, "duplicates": duplicates}


def seed_layers(directory: Path):
    paths = sorted(
        p
        for p in directory.glob("*.xlsx")
        if re.fullmatch(r"Список ДТП \(0[1-6] (желез|пострад)\.?\)\.xlsx", p.name)
    )
    if len(paths) != 12:
        raise ValueError("Для первого полугодия 2026 года нужны ровно 12 ведомостей ДТП")
    material, injured, seen = [], [], set()
    duplicates = 0
    for path in paths:
        result = parse_file(path.name, path.read_bytes())
        if result["errors"]:
            raise ValueError(path.name + ": " + "; ".join(result["errors"][:5]))
        duplicates += result["duplicates"]
        for row in result["layer"].rows:
            identity = json.dumps(
                [row.geometry, row.properties, row.source.longitude, row.source.latitude],
                sort_keys=True,
                ensure_ascii=False,
            )
            if identity in seen:
                duplicates += 1
                continue
            seen.add(identity)
            row.id = str(
                uuid5(NAMESPACE_URL, f"cit:{path.name}:{row.source.sheet}:{row.source.line}")
            )
            row.published = True
            target = (
                injured
                if sum(int(row.properties.get(k) or 0) for k in ("Погибло", "Ранено")) > 0
                else material
            )
            target.append(row)
    layers = []
    for name, rows, color in [
        ("ДТП без пострадавших", material, "#1b59a3"),
        ("ДТП с пострадавшими", injured, "#c0362c"),
    ]:
        rows.sort(
            key=lambda r: r.properties["Дата"] + " " + r.properties.get("Время", ""), reverse=True
        )
        layer = make_layer(name, rows, color)
        layer.id = str(uuid5(NAMESPACE_URL, "cit:" + name))
        layer.published = True
        layer.body = [
            k
            for k in (
                "Дата",
                "Время",
                "Место",
                "МО",
                "Населенный пункт",
                "Улица",
                "Дом",
                "Дорога",
                "Километр",
                "Метр",
                "Погибло",
                "Ранено",
            )
            if k in layer.fields
        ]
        layers.append(layer)
    return layers, duplicates


def spreadsheet(records: list[dict]) -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.title = "Объекты"
    fields = list(dict.fromkeys(k for r in records for k in r))
    for line, record in enumerate([dict(zip(fields, fields)), *records], 1):
        for col, key in enumerate(fields, 1):
            cell = sheet.cell(line, col, record.get(key, ""))
            # All exported strings are literal text, including =,+,-,@ prefixes.
            if isinstance(cell.value, str):
                cell.data_type = "s"
    output = io.BytesIO()
    book.save(output)
    book.close()
    return output.getvalue()
