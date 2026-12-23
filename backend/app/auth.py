import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, HTTPException, Request
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session as DBSession

from .config import settings
from .db import get_db
from .models import Audit, LoginAttempt, Session, User

COOKIE = "cit_session"
hasher = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
DUMMY = hasher.hash(secrets.token_urlsafe(32))


def now():
    return datetime.now(timezone.utc)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def user_info(user: User) -> dict:
    return {"id": user.id, "login": user.login, "role": user.role, "active": user.active}


def audit(db, user, action, **detail):
    if user:
        detail["actor"] = user.login
    db.add(Audit(user_id=user.id if user else None, action=action, detail=detail))


def create_user(db: DBSession, login: str, password: str, role: str) -> User:
    user = User(
        id=str(uuid4()),
        login=login.lower(),
        password_hash=hasher.hash(password),
        role=role,
        active=True,
    )
    db.add(user)
    db.flush()
    return user


def authenticate(db: DBSession, request: Request, login: str, password: str):
    stamp = now()
    ip = request.client.host if request.client else "unknown"
    # Deliberately ignore client-controlled Forwarded/X-Forwarded-For headers.
    db.execute(delete(LoginAttempt).where(LoginAttempt.created < stamp - timedelta(minutes=15)))
    attempts = db.scalar(
        select(func.count()).select_from(LoginAttempt).where(LoginAttempt.ip == ip)
    )
    if attempts >= settings().login_limit:
        db.commit()
        raise HTTPException(
            429,
            "Слишком много попыток входа. Повторите через 15 минут.",
            headers={"Retry-After": "900"},
        )
    user = db.scalar(select(User).where(User.login == login.lower()))
    valid = False
    try:
        valid = hasher.verify(user.password_hash if user else DUMMY, password)
    except (VerificationError, InvalidHashError):
        pass
    if not user or not user.active or not valid:
        db.add(LoginAttempt(ip=ip, login=login.lower()))
        audit(db, None, "login_failed", login=login.lower())
        db.commit()
        raise HTTPException(401, "Неверный логин или пароль")
    if hasher.check_needs_rehash(user.password_hash):
        user.password_hash = hasher.hash(password)
    token = secrets.token_urlsafe(48)
    db.execute(delete(Session).where(Session.expires < stamp))
    db.add(
        Session(
            token_hash=token_hash(token),
            user_id=user.id,
            expires=stamp + timedelta(hours=settings().session_hours),
            seen=stamp,
        )
    )
    audit(db, user, "login")
    db.commit()
    return user, token


def current_user(request: Request, db: DBSession = Depends(get_db)) -> User:
    token = request.cookies.get(COOKIE, "")
    session = db.get(Session, token_hash(token)) if token else None
    stamp = now()
    user = db.get(User, session.user_id) if session else None
    if (
        not session
        or not user
        or not user.active
        or session.expires <= stamp
        or session.seen + timedelta(minutes=settings().idle_minutes) <= stamp
    ):
        raise HTTPException(401, "Сессия завершена. Войдите заново.")
    session.seen = stamp
    db.commit()
    return user


def editor(user: User = Depends(current_user)):
    if user.role not in ("admin", "developer", "editor"):
        raise HTTPException(403, "Для изменения данных нужны права редактора")
    return user


def administrator(user: User = Depends(current_user)):
    if user.role not in ("admin", "developer"):
        raise HTTPException(403, "Нужны права администратора")
    return user


def check_management(db: DBSession, actor: User, target: User | None, role: str | None):
    """После блокировки состояния проверяет действующие права, включая параллельный отзыв.

    Разработчик обслуживает обычных сотрудников, но не назначает привилегии
    и не меняет других администраторов или разработчиков.
    """
    current = db.scalar(
        select(User).where(User.id == actor.id).execution_options(populate_existing=True)
    )
    if not current or not current.active or current.role not in ("admin", "developer"):
        raise HTTPException(403, "Доступ к администрированию отозван")
    if current.role == "developer" and (
        (target and target.role in ("admin", "developer")) or role in ("admin", "developer")
    ):
        raise HTTPException(403, "Управлять привилегированными ролями может только администратор")
