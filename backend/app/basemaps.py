"""Онлайн-подложки. Наружу уходят только номера тайлов и параметры поставщика."""

import asyncio
from contextlib import asynccontextmanager

import httpx
from fastapi import APIRouter, FastAPI, HTTPException, Request, Response

from .config import settings

router = APIRouter(prefix="/api/public", tags=["Подложки"])
MAX_BYTES = 1024 * 1024
PNG_HEADER = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x01\x00\x00\x00\x01\x00"


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Общий пул HTTPS без автоматических редиректов, cookie и записи URL с ключом в INFO."""
    async with httpx.AsyncHTTPTransport(
        limits=httpx.Limits(max_connections=24, max_keepalive_connections=12),
        trust_env=False,
    ) as transport:
        app.state.tiles = transport
        yield


def _key() -> str:
    return settings().yandex_tiles_api_key.get_secret_value().strip()


@router.get("/map-sources")
def available() -> list[str]:
    """Сообщаем, что Яндекс настроен, без публикации ключа."""
    return ["yandex"] if _key() else []


def _request(key: str, z: int, x: int, y: int) -> httpx.Request:
    """У обоих движков сетка XYZ Web Mercator. У Яндекса по умолчанию другая проекция."""
    return httpx.Request(
        "GET",
        "https://tiles.api-maps.yandex.ru/v1/tiles/",
        params={
            "apikey": key,
            "lang": "ru_RU",
            "x": x,
            "y": y,
            "z": z,
            "l": "map",
            "projection": "web_mercator",
        },
    )


async def _image(response: httpx.Response) -> bytes:
    """Проверяем PNG 256×256 до выдачи. Не пересылаем заголовки и тексты ошибок поставщика."""
    if response.status_code == 429:
        raise HTTPException(429, "Исчерпан лимит подложки")
    if (
        response.status_code == 200
        and response.headers.get("content-type", "").split(";")[0] == "image/png"
    ):
        data = bytearray()
        async for part in response.aiter_raw():
            if len(data) + len(part) > MAX_BYTES:
                break
            data.extend(part)
        else:
            if data.startswith(PNG_HEADER) and data.endswith(b"IEND\xaeB\x60\x82"):
                return bytes(data)
    raise HTTPException(502, "Не удалось получить тайл")


@router.get(
    "/basemaps/yandex/{z}/{x}/{y}.png",
    response_class=Response,
    responses={200: {"content": {"image/png": {}}}},
)
async def tile(request: Request, z: int, x: int, y: int) -> Response:
    """Доступ только к фиксированному адресу, без пользовательских параметров и кеша."""
    key = _key()
    if not key or not 4 <= z <= 20 or not (0 <= x < (1 << z) and 0 <= y < (1 << z)):
        raise HTTPException(404, "Тайл недоступен")
    if request.headers.get("sec-fetch-site") in {"cross-site", "same-site"}:
        raise HTTPException(403, "Недопустимый источник")
    try:
        async with asyncio.timeout(8):
            response = await request.app.state.tiles.handle_async_request(_request(key, z, x, y))
            try:
                return Response(await _image(response), media_type="image/png")
            finally:
                await response.aclose()
    except (TimeoutError, httpx.HTTPError):
        raise HTTPException(502, "Подложка временно недоступна") from None
