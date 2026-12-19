@echo off
chcp 65001 >nul
title E-Team Manager - panel plateforme
cd /d "%~dp0\..\.."
where python >nul 2>nul
if errorlevel 1 (
  echo Python n'est pas installe. Telechargez-le sur https://www.python.org puis relancez ce fichier.
  pause
  exit /b 1
)
start "" http://localhost:8790/tools/admin/
python -m http.server 8790 --bind 127.0.0.1
pause
