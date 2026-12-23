from functools import lru_cache
from pathlib import Path

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")

    database_url: str
    allowed_origins: list[str] = ["http://127.0.0.1:5180", "http://localhost:5180"]
    cookie_secure: bool = False
    session_hours: int = 8
    idle_minutes: int = 30
    login_limit: int = 10
    yandex_tiles_api_key: SecretStr = SecretStr("")


@lru_cache
def settings() -> Settings:
    return Settings()
