@echo off
chcp 65001 >nul
title E-Team Manager (local)
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n'est pas installe. Telechargez-le sur https://nodejs.org ^(version LTS^), puis relancez ce fichier.
  pause
  exit /b 1
)
if not exist node_modules\@electric-sql\pglite (
  echo Installation des dependances ^(une seule fois^)...
  call npm install --no-audit --no-fund
)
set ETM_OPEN=1
node dev\server.mjs 8787
pause
