import json
from threading import Lock
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, insert, literal_column, select

from . import models as m
from . import validation as v
from .auth import audit
from .privacy import public_geometry, search_text, visible_fields


def lock_state(db, revision=None):
    state = db.scalar(select(m.State).where(m.State.id == 1).with_for_update())
    if state is None:
        raise HTTPException(503, "База не подготовлена. Выполните миграции.")
    if revision is not None and revision != f'"{state.revision}"':
        raise HTTPException(
            409, "Данные изменил другой сотрудник. Обновите страницу перед сохранением."
        )
    return state


def store_layers(db, layers: list[v.Layer], state, user=None):
    from geoalchemy2.shape import from_shape
    from shapely.geometry import shape

    if len(layers) > 200 or sum(len(layer.rows) for layer in layers) > 100000:
        raise HTTPException(422, "Допускается до 200 слоёв и 100 000 объектов")
    ids = [row.id for layer in layers for row in layer.rows]
    if len({layer.id for layer in layers}) != len(layers) or len(set(ids)) != len(ids):
        raise HTTPException(422, "Идентификаторы слоёв и объектов должны быть уникальны")
    # Entire editor snapshot is replaced in one transaction; failed validation
    # or any SQL error leaves the previous revision intact.
    db.execute(delete(m.Object))
    db.execute(delete(m.Layer))
    for position, layer in enumerate(layers):
        db.execute(insert(m.Layer), layer.model_dump(exclude={"rows"}) | {"position": position})
        fields = visible_fields(layer)
        batch = []
        for index, row in enumerate(layer.rows):
            props = row.properties
            public_props = {k: props.get(k, "") for k in fields}
            public_geom = public_geometry(row.geometry, accident="Вид ДТП" in layer.fields)
            batch.append(
                dict(
                    id=row.id,
                    layer_id=layer.id,
                    position=index,
                    published=row.published,
                    properties=props,
                    source=row.source.model_dump() if row.source else None,
                    geom=from_shape(shape(row.geometry), srid=4326),
                    public_geom=from_shape(shape(public_geom), srid=4326),
                    public_properties=public_props,
                    search=search_text(layer.name, props),
                    public_search=search_text(layer.name, public_props),
                )
            )
            if len(batch) == 500:
                db.execute(insert(m.Object), batch)
                batch.clear()
        if batch:
            db.execute(insert(m.Object), batch)
    state.revision += 1
    audit(db, user, "save_layers", layers=len(layers), objects=len(ids), revision=state.revision)
    db.flush()


def object_columns(private):
    props = m.Object.properties if private else m.Object.public_properties
    geom = m.Object.geom if private else m.Object.public_geom
    columns = [
        m.Object.id,
        m.Object.layer_id,
        m.Object.published,
        props.label("properties"),
        func.ST_AsGeoJSON(geom, 15).label("geometry"),
    ]
    if private:
        columns.append(m.Object.source)
    return columns


def feature(record, private):
    data = {
        "type": "Feature",
        "id": record.id,
        "published": record.published,
        "geometry": json.loads(record.geometry),
        "properties": record.properties,
    }
    if private and record.source:
        data["source"] = record.source
    return data


def list_layers(db, private):
    query = select(m.Layer).order_by(m.Layer.position)
    if not private:
        query = query.where(m.Layer.published.is_(True))
    layers = db.scalars(query).all()
    by_id = {}
    result = []
    for layer in layers:
        fields = layer.fields if private else visible_fields(layer)
        data = dict(
            id=layer.id,
            name=layer.name,
            color=layer.color,
            published=layer.published,
            fields=fields,
            hidden=layer.hidden if private else [],
            title=layer.title if layer.title in fields else "",
            body=[f for f in layer.body if f in fields],
            rows=[],
        )
        result.append(data)
        by_id[layer.id] = data
    if not by_id:
        return result
    objects = (
        select(*object_columns(private))
        .where(m.Object.layer_id.in_(by_id))
        .order_by(m.Object.position)
    )
    if not private:
        objects = objects.where(m.Object.published.is_(True))
    for record in db.execute(objects):
        by_id[record.layer_id]["rows"].append(feature(record, private))
    return result


_public_lock = Lock()
_public_cache: tuple[tuple[int, str], str, bytes] | None = None


def public_snapshot(db) -> tuple[str, bytes]:
    """Готовим JSON только из опубликованных полей и записей, один раз на версию.

    FOR SHARE совместим с чтением и исключает смену правил публикации между
    запросами слоёв и объектов. Сверяем версию в БД на каждом чтении. PostgreSQL
    xmin различает снимки с одинаковым номером после пересоздания строки state.
    В памяти процесса остаётся только последний публичный ответ.
    """
    global _public_cache
    version = db.execute(
        select(m.State.revision, literal_column("xmin::text"))
        .where(m.State.id == 1)
        .with_for_update(read=True)
    ).one()
    key = (version[0], version[1])
    with _public_lock:
        if _public_cache is None or _public_cache[0] != key:
            body = json.dumps(
                list_layers(db, False), ensure_ascii=False, allow_nan=False, separators=(",", ":")
            ).encode()
            _public_cache = (key, f'W/"public-{uuid4().hex}"', body)
        return _public_cache[1], _public_cache[2]
