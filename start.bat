@echo off
rem First run installs everything, then opens the app. For phone access: start.bat --lan
chcp 65001 >nul
set PYTHONUTF8=1
cd /d "%~dp0"
if not exist .venv (
  py -3 -m venv .venv || (echo Python 3.10 or newer is required: https://www.python.org/downloads/ & pause & exit /b 1)
)
.venv\Scripts\python -m pip install -q --disable-pip-version-check -r requirements.txt || (pause & exit /b 1)
if not exist app\dist\index.html (
  pushd app
  call npm ci && call npm run build
  popd
)
if not exist models\waraqa\models\v1.onnx .venv\Scripts\python scripts\setup_models.py
.venv\Scripts\python -m server %*
pause
