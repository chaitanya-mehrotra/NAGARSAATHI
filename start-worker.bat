@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (echo Missing .venv. See docs\DEPLOY_FREE.md & pause & exit /b 1)
findstr /i /c:"<ref>" /c:"<password>" /c:"<pooler-host>" /c:"<secret key>" /c:"<your-app>" .env >nul && (echo Fill in the placeholders in .env first. & notepad .env & pause & exit /b 1)
echo.
echo Starting NagarSaathi YOLO11n Worker for Render Hybrid Mode (Option A)...
echo This connects your laptop YOLO validator to the Supabase DB and Storage used by Render.
echo Keep this window open during demos. Press Ctrl+C to stop.
echo.
set PYTHONPATH=%CD%\services\api;%CD%\services\worker
.venv\Scripts\python.exe -m alembic upgrade head
if errorlevel 1 (echo Migration check failed. Check DATABASE_URL in .env & pause & exit /b 1)
.venv\Scripts\python.exe -m worker
pause
