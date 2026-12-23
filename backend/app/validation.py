import math
import re
from datetime import date, datetime, timedelta
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Text = Annotated[str, Field(min_length=1, max_length=200)]
Identifier = Annotated[str, Field(min_length=1, max_length=512)]
FORBIDDEN = {"__proto__", "constructor", "prototype"}
COUNTS = ("Погибло", "Ранено", "Погибло детей", "Ранено детей")


def normalize_date(value: Any) -> str:
    text = str(value).strip()
    try:
        if re.fullmatch(r"\d{5}", text):
            return (date(1899, 12, 30) + timedelta(days=int(text))).isoformat()
        for fmt in ("%Y-%m-%d", "%d.%m.%Y"):
            try:
                return datetime.strptime(text, fmt).date().isoformat()
            except ValueError:
                continue
    except (OverflowError, ValueError):
        pass
    raise ValueError("Некорректная дата: ожидается ГГГГ-ММ-ДД или ДД.ММ.ГГГГ")


def properties(value: Any) -> dict[str, str]:
    if not isinstance(value, dict) or not 1 <= len(value) <= 128:
        raise ValueError("Нужно от 1 до 128 полей объекта")
    result = {}
    for key, raw in value.items():
        if not isinstance(key, str) or key in FORBIDDEN or not 1 <= len(key) <= 200:
            raise ValueError("Недопустимое название поля")
        if isinstance(raw, (dict, list, bool)):
            raise ValueError(f"Поле «{key}» должно содержать текст или число")
        text = "" if raw is None else str(raw).strip()
        if len(text) > 4096 or any(ord(c) < 32 and c not in "\n\r\t" for c in text):
            raise ValueError(f"Поле «{key}»: слишком длинное значение или управляющие символы")
        if key in ("Дата", "date") and text:
            text = normalize_date(text)
        if key in COUNTS and text and not re.fullmatch(r"\d{1,6}", text):
            raise ValueError(f"Поле «{key}»: ожидается неотрицательное целое число")
        if (
            key == "Время"
            and text
            and not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?", text)
        ):
            raise ValueError("Некорректное время: ожидается ЧЧ:ММ")
        result[key] = text
    if any(key in result for key in ("Вид ДТП", *COUNTS, "Наличие пострадавших от ДТП")):
        for key in ("Дата", "Вид ДТП"):
            if not result.get(key):
                raise ValueError(f"Не заполнено обязательное поле «{key}»")
    for parent, child in [("Погибло", "Погибло детей"), ("Ранено", "Ранено детей")]:
        if result.get(parent) and result.get(child) and int(result[child]) > int(result[parent]):
            raise ValueError(f"Поле «{child}» не может быть больше «{parent}»")
    if not any(result.values()):
        raise ValueError("Заполните хотя бы один атрибут")
    return result


def geometry(value: Any) -> dict:
    if not isinstance(value, dict) or set(value) != {"type", "coordinates"}:
        raise ValueError("Ожидается геометрия GeoJSON Point или Polygon")
    coordinates = value["coordinates"]

    def point(p):
        if not isinstance(p, (list, tuple)) or len(p) != 2:
            raise ValueError("Укажите долготу и широту в WGS84")
        if any(
            isinstance(c, bool) or not isinstance(c, (float, int)) or not math.isfinite(c)
            for c in p
        ):
            raise ValueError("Координаты должны быть конечными числами")
        if abs(p[0]) > 180 or abs(p[1]) > 85.051129:
            raise ValueError("Долгота должна быть в пределах ±180°, широта — ±85.051129°")

    if value["type"] == "Point":
        point(coordinates)
    elif value["type"] == "Polygon":
        if not isinstance(coordinates, list) or not coordinates or len(coordinates) > 100:
            raise ValueError("Нет колец Polygon или их слишком много")
        if sum(len(r) if isinstance(r, list) else 0 for r in coordinates) > 20000:
            raise ValueError("Слишком много вершин Polygon")
        for ring in coordinates:
            if not isinstance(ring, list) or len(ring) < 4 or ring[0] != ring[-1]:
                raise ValueError(
                    "Кольца Polygon должны быть замкнуты и содержать минимум 4 вершины"
                )
            for p in ring:
                point(p)
        from shapely.geometry import shape
        from shapely.validation import explain_validity

        polygon = shape(value)
        if polygon.is_empty or not polygon.is_valid or polygon.area == 0:
            raise ValueError("Некорректная топология Polygon: " + explain_validity(polygon))
    else:
        raise ValueError("Поддерживаются только Point и Polygon")
    return value


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Source(StrictModel):
    file: Text
    sheet: Text
    line: int = Field(ge=1, le=1048576)
    longitude: str = Field(max_length=64)
    latitude: str = Field(max_length=64)


class Row(StrictModel):
    type: Literal["Feature"] = "Feature"
    id: Identifier
    published: bool = False
    geometry: dict
    properties: dict[str, str]
    source: Source | None = None

    _geometry = field_validator("geometry", mode="before")(geometry)
    _properties = field_validator("properties", mode="before")(properties)


class Layer(StrictModel):
    id: Identifier
    name: Text
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    published: bool = False
    fields: list[Text] = Field(max_length=128)
    hidden: list[Text] = Field(max_length=128)
    title: str = Field(max_length=200)
    body: list[Text] = Field(max_length=128)
    rows: list[Row] = Field(max_length=100000)

    @model_validator(mode="after")
    def coherent(self):
        if not self.name.strip():
            raise ValueError("Введите название слоя")
        self.name = self.name.strip()
        for values in (self.fields, self.hidden, self.body):
            if len(values) != len(set(values)) or any(k in FORBIDDEN for k in values):
                raise ValueError("Названия полей должны быть уникальны и допустимы")
        keys = set(self.fields)
        if not set(self.hidden + self.body).issubset(keys) or self.title and self.title not in keys:
            raise ValueError("Настройки карточки ссылаются на неизвестное поле")
        if any(not set(r.properties).issubset(keys) for r in self.rows):
            raise ValueError("Атрибут объекта отсутствует в списке полей слоя")
        if len({r.id for r in self.rows}) != len(self.rows):
            raise ValueError("Повторяются идентификаторы объектов")
        return self
