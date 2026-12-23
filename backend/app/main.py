import json
from datetime import date
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from geoalchemy2 import Geography
from pydantic import Field
from sqlalchemy import cast, delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DBSession

from . import auth, basemaps, importer, service
from . import models as m
from . import validation as v
from .config import settings
from .db import get_db
from .privacy import normalize

app = FastAPI(
    lifespan=basemaps.lifespan,
    title="ЦИТ ВО · API карты объектов",
    version="1.0.0",
    description="Публичные обезличенные данные и рабочее место сотрудников. Сессия — HttpOnly cookie; изменения требуют X-Requested-With: CIT.",
)
app.include_router(basemaps.router)
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=4)
DB = Annotated[DBSession, Depends(get_db)]
Employee = Annotated[m.User, Depends(auth.current_user)]
Editor = Annotated[m.User, Depends(auth.editor)]
Administrator = Annotated[m.User, Depends(auth.administrator)]


class BodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        limit = 16 * 1024 * 1024 if scope["path"].endswith("/imports/preview") else 64 * 1024 * 1024
        size = 0
        headers = dict(scope["headers"])
        try:
            declared = int(headers.get(b"content-length", b"0"))
        except ValueError:
            return await JSONResponse({"detail": "Некорректный размер запроса"}, 400)(
                scope, receive, send
            )
        if declared > limit:
            return await JSONResponse({"detail": "Превышен допустимый размер запроса"}, 413)(
                scope, receive, send
            )

        async def limited_receive():
            nonlocal size
            message = await receive()
            size += len(message.get("body", b""))
            if size > limit:
                raise HTTPException(413, "Превышен допустимый размер запроса")
            return message

        await self.app(scope, limited_receive, send)


app.add_middleware(BodyLimit)


@app.middleware("http")
async def security(request: Request, call_next):
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        origin = request.headers.get("origin")
        if origin and origin not in settings().allowed_origins:
            return JSONResponse({"detail": "Недопустимый источник запроса"}, status_code=403)
        if request.headers.get("x-requested-with") != "CIT":
            return JSONResponse(
                {"detail": "Не указан заголовок X-Requested-With: CIT"}, status_code=403
            )
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    return response


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    errors = [
        {"path": ".".join(map(str, e["loc"])), "message": str(e["msg"])} for e in exc.errors()[:30]
    ]
    return JSONResponse({"detail": "Проверьте данные запроса", "errors": errors}, status_code=422)


@app.get("/api/health", tags=["Состояние"])
def health(db: DB):
    return {
        "status": "ok",
        "database": db.scalar(text("SELECT PostGIS_Version()")),
        "revision": db.get(m.State, 1).revision,
    }


class Login(v.StrictModel):
    login: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


@app.post("/api/session", tags=["Сессия"])
def login(data: Login, request: Request, response: Response, db: DB):
    user, token = auth.authenticate(db, request, data.login, data.password)
    response.set_cookie(
        auth.COOKIE,
        token,
        httponly=True,
        secure=settings().cookie_secure,
        samesite="strict",
        max_age=settings().session_hours * 3600,
        path="/api",
    )
    return auth.user_info(user)


@app.get("/api/session", tags=["Сессия"])
def session(user: Employee):
    return auth.user_info(user)


@app.delete("/api/session", status_code=204, tags=["Сессия"])
def logout(request: Request, response: Response, db: DB):
    uid = db.scalar(
        delete(m.Session)
        .where(m.Session.token_hash == auth.token_hash(request.cookies.get(auth.COOKIE, "")))
        .returning(m.Session.user_id)
    )
    if uid:
        auth.audit(db, db.get(m.User, uid), "logout")
    db.commit()
    response.delete_cookie(
        auth.COOKIE, path="/api", httponly=True, samesite="strict", secure=settings().cookie_secure
    )


@app.get("/api/public/layers", tags=["Слои"])
def public_layers(db: DB, if_none_match: Annotated[str | None, Header()] = None):
    etag, body = service.public_snapshot(db)
    if if_none_match == etag:
        return Response(status_code=304, headers={"ETag": etag})
    return Response(body, media_type="application/json", headers={"ETag": etag})


@app.get("/api/admin/layers", tags=["Слои"])
def private_layers(db: DB, user: Employee):
    state = db.scalar(select(m.State).where(m.State.id == 1).with_for_update(read=True))
    return JSONResponse(service.list_layers(db, True), headers={"ETag": f'"{state.revision}"'})


@app.put("/api/admin/layers", tags=["Слои"])
def save_layers(
    data: list[v.Layer],
    db: DB,
    user: Editor,
    if_match: Annotated[str | None, Header()] = None,
):
    if if_match is None:
        raise HTTPException(
            428, "Перед сохранением загрузите актуальную версию слоёв (ETag / If-Match)"
        )
    state = service.lock_state(db, if_match)
    service.store_layers(db, data, state, user)
    result = JSONResponse(service.list_layers(db, True), headers={"ETag": f'"{state.revision}"'})
    db.commit()
    return result


@app.post("/api/admin/imports/preview", tags=["Импорт"])
def preview_import(file: UploadFile, user: Editor):
    data = file.file.read(importer.MAX_FILE + 1)
    try:
        return importer.parse_file(file.filename or "", data)
    except (ValueError, TypeError, OSError) as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        file.file.close()


TEMPLATE = [
    {
        "Дата": "2026-06-01",
        "Вид ДТП": "Столкновение",
        "Долгота": 44.506,
        "Широта": 48.708,
        "Время": "12:00",
        "МО": "Волгоград",
        "Погибло": 0,
        "Ранено": 0,
    }
]


@app.get("/api/templates/{format}", tags=["Импорт"])
def template(format: Literal["xlsx", "json"], user: Employee):
    if format == "json":
        return Response(
            json.dumps(TEMPLATE, ensure_ascii=False, indent=2),
            media_type="application/json",
            headers={"Content-Disposition": 'attachment; filename="objects.json"'},
        )
    return Response(
        importer.spreadsheet(TEMPLATE),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="objects.xlsx"'},
    )


class ObjectQuery:
    def __init__(
        self,
        q: str = Query("", max_length=200),
        layer_id: list[str] = Query(default=[]),
        date_from: date | None = None,
        date_to: date | None = None,
        filters: str = Query("{}", max_length=4000),
        longitude: float | None = Query(None, ge=-180, le=180, allow_inf_nan=False),
        latitude: float | None = Query(None, ge=-85.051129, le=85.051129, allow_inf_nan=False),
        radius: float | None = Query(None, gt=0, le=100000, allow_inf_nan=False),
        limit: int = Query(100, ge=1, le=1000),
        offset: int = Query(0, ge=0),
        sort: Literal["date", "name", "distance"] = "date",
    ):
        if date_from and date_to and date_from > date_to:
            raise HTTPException(422, "Конечная дата должна быть не раньше начальной")
        if any(v is not None for v in (longitude, latitude, radius)) and not all(
            v is not None for v in (longitude, latitude, radius)
        ):
            raise HTTPException(422, "Для поиска в радиусе укажите longitude, latitude и radius")
        if sort == "distance" and radius is None:
            raise HTTPException(422, "Сортировка по расстоянию требует центр и радиус")
        try:
            values = json.loads(filters)
            if (
                not isinstance(values, dict)
                or len(values) > 20
                or any(
                    not isinstance(k, str)
                    or not isinstance(v, str)
                    or len(k) > 200
                    or len(v) > 4096
                    for k, v in values.items()
                )
            ):
                raise ValueError()
        except ValueError as exc:
            raise HTTPException(
                422, "filters должен быть JSON-объектом со строковыми значениями"
            ) from exc
        self.q, self.layer_id, self.date_from, self.date_to = q, layer_id, date_from, date_to
        self.filters, self.longitude, self.latitude, self.radius = (
            values,
            longitude,
            latitude,
            radius,
        )
        self.limit, self.offset, self.sort = limit, offset, sort


def object_query(params: ObjectQuery, private: bool):
    props = m.Object.properties if private else m.Object.public_properties
    geom = m.Object.geom if private else m.Object.public_geom
    search = m.Object.search if private else m.Object.public_search
    query = select(*service.object_columns(private)).join(m.Layer, m.Object.layer_id == m.Layer.id)
    if not private:
        query = query.where(m.Layer.published.is_(True), m.Object.published.is_(True))
    if params.layer_id:
        query = query.where(m.Object.layer_id.in_(params.layer_id))
    for word in normalize(params.q).split():
        query = query.where(search.contains(word, autoescape=True))
    for field, value in params.filters.items():
        query = query.where(props[field].astext == value)
    day = func.coalesce(props["Дата"].astext, props["date"].astext)
    if params.date_from:
        query = query.where(day >= params.date_from.isoformat())
    if params.date_to:
        query = query.where(day <= params.date_to.isoformat())
    distance = None
    if params.radius is not None:
        center = cast(
            func.ST_SetSRID(func.ST_MakePoint(params.longitude, params.latitude), 4326), Geography
        )
        geography = cast(geom, Geography)
        query = query.where(func.ST_DWithin(geography, center, params.radius))
        distance = func.ST_Distance(geography, center)
        query = query.add_columns(distance.label("distance"))
    order = (
        distance
        if params.sort == "distance"
        else (props[m.Layer.title].astext if params.sort == "name" else day.desc().nulls_last())
    )
    return query.order_by(order, m.Object.id)


def objects(db, params, private):
    query = object_query(params, private)
    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    features = []
    for record in db.execute(query.limit(params.limit).offset(params.offset)):
        item = service.feature(record, private) | {"layer_id": record.layer_id}
        if params.radius is not None:
            item["distance"] = round(record.distance, 3)
        features.append(item)
    return {
        "type": "FeatureCollection",
        "features": features,
        "total": total,
        "limit": params.limit,
        "offset": params.offset,
    }


@app.get("/api/public/objects", tags=["Поиск и геоанализ"])
def public_objects(db: DB, params: ObjectQuery = Depends()):
    return objects(db, params, False)


@app.get("/api/admin/objects", tags=["Поиск и геоанализ"])
def private_objects(db: DB, user: Employee, params: ObjectQuery = Depends()):
    return objects(db, params, True)


def export_objects(db, params, private, format):
    query = object_query(params, private).limit(20001)
    rows = db.execute(query).all()
    if len(rows) > 20000:
        raise HTTPException(
            422, "Для выгрузки выберите не больше 20 000 объектов с помощью фильтров"
        )
    if format == "json":
        return JSONResponse(
            {"type": "FeatureCollection", "features": [service.feature(r, private) for r in rows]},
            headers={"Content-Disposition": 'attachment; filename="objects.geojson"'},
        )
    data = []
    for row in rows:
        geom = json.loads(row.geometry)
        coords = (
            dict(zip(("Долгота", "Широта"), geom["coordinates"]))
            if geom["type"] == "Point"
            else {"Геометрия": row.geometry}
        )
        data.append(row.properties | coords)
    return Response(
        importer.spreadsheet(data),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="objects.xlsx"'},
    )


@app.get("/api/public/export/{format}", tags=["Выгрузка"])
def public_export(format: Literal["json", "xlsx"], db: DB, params: ObjectQuery = Depends()):
    return export_objects(db, params, False, format)


@app.get("/api/admin/export/{format}", tags=["Выгрузка"])
def private_export(
    format: Literal["json", "xlsx"], db: DB, user: Employee, params: ObjectQuery = Depends()
):
    return export_objects(db, params, True, format)


class NewUser(v.StrictModel):
    login: str = Field(pattern=r"^[a-zA-Z0-9_.-]{3,64}$")
    password: str = Field(min_length=12, max_length=256)
    role: Literal["admin", "developer", "editor", "viewer"]


class UserPatch(v.StrictModel):
    password: str | None = Field(default=None, min_length=12, max_length=256)
    role: Literal["admin", "developer", "editor", "viewer"] | None = None
    active: bool | None = None


@app.get("/api/admin/users", tags=["Сотрудники"])
def users(db: DB, user: Administrator):
    return [auth.user_info(u) for u in db.scalars(select(m.User).order_by(m.User.login))]


@app.post("/api/admin/users", status_code=201, tags=["Сотрудники"])
def add_user(data: NewUser, db: DB, user: Administrator):
    service.lock_state(db)
    auth.check_management(db, user, None, data.role)
    try:
        created = auth.create_user(db, data.login, data.password, data.role)
        auth.audit(
            db, user, "create_user", target=created.id, login=created.login, role=created.role
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Такой логин уже существует") from exc
    return auth.user_info(created)


@app.patch("/api/admin/users/{user_id}", tags=["Сотрудники"])
def update_user(user_id: str, data: UserPatch, db: DB, user: Administrator):
    service.lock_state(db)
    target = db.get(m.User, user_id)
    if not target:
        raise HTTPException(404, "Учётная запись не найдена")
    auth.check_management(db, user, target, data.role)
    if target.id == user.id and (data.active is False or data.role not in (None, "admin")):
        raise HTTPException(
            422, "Нельзя отключить или понизить собственную учётную запись администратора"
        )
    if (
        target.role == "admin"
        and target.active
        and (data.active is False or data.role not in (None, "admin"))
    ):
        ensure_other_admin(db, target)
    if data.role is not None:
        target.role = data.role
    if data.active is not None:
        target.active = data.active
    if data.password is not None:
        target.password_hash = auth.hasher.hash(data.password)
    db.execute(delete(m.Session).where(m.Session.user_id == target.id))
    auth.audit(
        db,
        user,
        "update_user",
        target=target.id,
        role=target.role,
        active=target.active,
        login=target.login,
        credentials_changed=data.password is not None,
    )
    db.commit()
    return auth.user_info(target)


def ensure_other_admin(db: DBSession, target: m.User):
    """Вызывается под общей блокировкой изменений учётных записей."""
    other = db.scalar(
        select(m.User.id).where(m.User.role == "admin", m.User.active, m.User.id != target.id)
    )
    if not other:
        raise HTTPException(409, "Нельзя лишить доступа последнего администратора")


@app.delete("/api/admin/users/{user_id}", status_code=204, tags=["Сотрудники"])
def remove_user(user_id: str, db: DB, user: Administrator):
    """Удаляет аккаунт и его сессии, сохраняет историю действий и данные ДТП."""
    service.lock_state(db)
    target = db.get(m.User, user_id)
    if not target:
        raise HTTPException(404, "Учётная запись не найдена")
    auth.check_management(db, user, target, None)
    if target.id == user.id or target.login == "demo":
        raise HTTPException(422, "Свою или защищённую учётную запись удалить нельзя")
    if target.role == "admin" and target.active:
        ensure_other_admin(db, target)
    auth.audit(db, user, "delete_user", target=target.id, login=target.login, role=target.role)
    db.delete(target)
    db.commit()


@app.get("/api/admin/overview", tags=["Сотрудники"])
def overview(db: DB, user: Administrator):
    """Количество опубликованных объектов учитывает и флаг записи, и доступ к слою."""
    rows = db.execute(
        select(
            m.Layer.name,
            m.Layer.published,
            func.count(m.Object.id),
            func.count(m.Object.id).filter(m.Object.published, m.Layer.published),
        )
        .outerjoin(m.Object, m.Object.layer_id == m.Layer.id)
        .group_by(m.Layer.id)
        .order_by(m.Layer.position)
    )
    return {
        "revision": db.get(m.State, 1).revision,
        "layers": [
            {"name": name, "published": published, "total": total, "visible": visible}
            for name, published, total, visible in rows
        ],
    }


@app.get("/api/admin/audit", tags=["Сотрудники"])
def audit_log(
    db: DB,
    user: Administrator,
    limit: int = Query(100, ge=1, le=1000),
    before: int | None = Query(None, gt=0),
):
    """Курсор по ID не пропускает строки при появлении новых событий."""
    query = select(m.Audit).order_by(m.Audit.id.desc()).limit(limit)
    if before is not None:
        query = query.where(m.Audit.id < before)
    return [
        {
            "id": a.id,
            "user_id": a.user_id,
            "action": a.action,
            "detail": a.detail,
            "created": a.created,
        }
        for a in db.scalars(query)
    ]
