from datetime import datetime
from typing import Any

from geoalchemy2 import Geography, Geometry
from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, cast, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    login: Mapped[str] = mapped_column(String(64), unique=True)
    password_hash: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(String(16))
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Session(Base):
    __tablename__ = "sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    seen: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ip: Mapped[str] = mapped_column(String(128), index=True)
    login: Mapped[str] = mapped_column(String(64))
    created: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class Audit(Base):
    __tablename__ = "audit"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(36))
    action: Mapped[str] = mapped_column(String(64))
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    created: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class State(Base):
    __tablename__ = "state"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    seeded: Mapped[bool] = mapped_column(Boolean, default=False)


class Layer(Base):
    __tablename__ = "layers"
    id: Mapped[str] = mapped_column(String(512), primary_key=True)
    position: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(200))
    color: Mapped[str] = mapped_column(String(7))
    published: Mapped[bool] = mapped_column(Boolean, default=False)
    fields: Mapped[list[str]] = mapped_column(JSONB)
    hidden: Mapped[list[str]] = mapped_column(JSONB)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[list[str]] = mapped_column(JSONB)


class Object(Base):
    __tablename__ = "objects"
    id: Mapped[str] = mapped_column(String(512), primary_key=True)
    layer_id: Mapped[str] = mapped_column(ForeignKey("layers.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    published: Mapped[bool] = mapped_column(Boolean, default=False)
    properties: Mapped[dict[str, str]] = mapped_column(JSONB)
    source: Mapped[dict | None] = mapped_column(JSONB)
    geom = mapped_column(Geometry("GEOMETRY", srid=4326, spatial_index=True), nullable=False)
    public_properties: Mapped[dict[str, str]] = mapped_column(JSONB)
    public_geom = mapped_column(Geometry("GEOMETRY", srid=4326, spatial_index=True), nullable=False)
    search: Mapped[str] = mapped_column(Text)
    public_search: Mapped[str] = mapped_column(Text)


Index("ix_objects_geom_geography", cast(Object.geom, Geography), postgresql_using="gist")
Index(
    "ix_objects_public_geom_geography", cast(Object.public_geom, Geography), postgresql_using="gist"
)
