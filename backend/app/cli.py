import argparse
import getpass
import re
from pathlib import Path

from sqlalchemy import select

from . import auth, service
from . import models as m
from .config import ROOT
from .db import SessionLocal
from .importer import seed_layers


def main():
    parser = argparse.ArgumentParser(description="Управление сервером ЦИТ ВО")
    commands = parser.add_subparsers(dest="command", required=True)
    user = commands.add_parser("create-admin", help="Создать первого администратора")
    user.add_argument("--login", default="admin")
    seed = commands.add_parser("seed", help="Однократно загрузить 12 ведомостей за 2026 год")
    seed.add_argument("--directory", type=Path, default=ROOT / "Исходники" / "Исходные данные по ДТП")
    args = parser.parse_args()
    with SessionLocal() as db:
        if args.command == "create-admin":
            if db.scalar(select(m.User).where(m.User.role == "admin")):
                parser.error(
                    "Администратор уже существует; создавайте сотрудников через панель управления"
                )
            if not re.fullmatch(r"[a-zA-Z0-9_.-]{3,64}", args.login):
                parser.error("Логин: 3–64 латинских буквы, цифры, _, . или -")
            password = getpass.getpass("Пароль администратора (минимум 12 символов): ")
            if not 12 <= len(password) <= 256 or password != getpass.getpass("Повторите пароль: "):
                parser.error("Пароли не совпадают или длина не от 12 до 256 символов")
            created = auth.create_user(db, args.login, password, "admin")
            auth.audit(db, created, "bootstrap_admin")
            db.commit()
            print("Администратор создан:", created.login)
        else:
            state = service.lock_state(db)
            if state.seeded:
                print(
                    "Исходные данные уже загружены. Сохранённые изменения оставлены без изменений."
                )
                return
            if db.scalar(select(m.Layer.id).limit(1)):
                parser.error(
                    "База уже содержит слои. Загрузите ведомости через импорт без замены базы."
                )
            layers, duplicates = seed_layers(args.directory)
            service.store_layers(db, layers, state)
            state.seeded = True
            db.commit()
            print(
                "Файлов: 12; записей:",
                sum(len(layer.rows) for layer in layers),
                "; полных повторов:",
                duplicates,
            )
            for layer in layers:
                print(layer.name, len(layer.rows))


if __name__ == "__main__":
    main()
