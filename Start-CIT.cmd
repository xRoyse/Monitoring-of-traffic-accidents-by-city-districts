@echo off
setlocal
title CIT - Frontend and API
pushd "%~dp0" || exit /b 1
if not exist .env powershell -NoProfile -Command "$key=[guid]::NewGuid().ToString('N'); [IO.File]::WriteAllText((Join-Path $PWD '.env'), [IO.File]::ReadAllText((Join-Path $PWD '.env.example')).Replace('CHANGE_ME',$key))"
echo Starting CIT.
docker compose up --build -d --wait --wait-timeout 240
if errorlevel 1 goto failed
docker compose exec -T api python -c "from app.db import SessionLocal; from app.models import User; from sqlalchemy import select; db=SessionLocal(); print('Admin account found.' if db.scalar(select(User.id).where(User.role=='admin')) else 'To create your first admin, run: docker compose exec api python -m app.cli create-admin')"
echo Open http://127.0.0.1:8080/
start "" http://127.0.0.1:8080/
popd
exit /b 0
:failed
docker compose ps -a
docker compose logs --no-color --tail 40 api db web
popd
pause
exit /b 1

