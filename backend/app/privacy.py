import math
import re

# Restrictive starting policy from «Перечень данных публичная и закрытая версии».
# Changing this allowlist is an explicit server deployment decision.
PUBLIC_FIELDS = frozenset(
    {
        "Дата",
        "Вид ДТП",
        "МО",
        "Район/Город",
        "Населенный пункт",
        "Погибло",
        "Ранено",
        "Наличие пострадавших от ДТП",
        "Состояние проезжей части",
        "Состояние погоды",
        "Освещение",
        "Вид покрытия",
        "Количество полос",
        "Дорога в плане",
        "Профиль дороги",
        "Является местом концентрации ДТП",
    }
)


def visible_fields(layer) -> list[str]:
    return [f for f in layer.fields if f in PUBLIC_FIELDS and f not in layer.hidden]


def public_geometry(geometry: dict, *, accident: bool = False) -> dict:
    """Для точек ДТП сохраняем исходную геометрию, не раскрывая закрытые атрибуты."""
    if geometry["type"] == "Point":
        if accident:
            return geometry
        return {"type": "Point", "coordinates": [round(c, 2) for c in geometry["coordinates"]]}
    from shapely.geometry import box, mapping, shape

    xmin, ymin, xmax, ymax = shape(geometry).bounds
    xmin, ymin = math.floor(xmin * 100) / 100, math.floor(ymin * 100) / 100
    xmax, ymax = math.ceil(xmax * 100) / 100, math.ceil(ymax * 100) / 100
    return mapping(box(xmin, ymin, max(xmax, xmin + 0.01), max(ymax, ymin + 0.01)))


def search_text(name: str, properties: dict[str, str]) -> str:
    values = [name, *properties.values()]
    for key in ("Дата", "date"):
        if re.fullmatch(r"\d{4}-\d\d-\d\d", properties.get(key, "")):
            values.append(".".join(reversed(properties[key].split("-"))))
    return normalize(" ".join(values))


def normalize(value: str) -> str:
    return " ".join(value.casefold().replace("ё", "е").split())
