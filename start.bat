@echo off
rem First run installs everything, then opens the app. For phone access: start.bat --lan
rem uv fetches a private Python 3.13, because the OCR library does not support every Python version.
setlocal
chcp 65001 >nul
set PYTHONUTF8=1
cd /d "%~dp0"
set "VPY=.venv\Scripts\python.exe"

if not exist "%VPY%" goto install
"%VPY%" -c "import waraqa, nuqta, onnxruntime, psutil, cv2, PIL" >nul 2>nul
if not errorlevel 1 goto ready

:install
echo [1/3] Preparing...
if not exist .uv\Scripts\uv.exe (
  py -3 -m venv .uv 2>nul || python -m venv .uv 2>nul
)
if not exist .uv\Scripts\python.exe goto nopython
if not exist .uv\Scripts\uv.exe .uv\Scripts\python.exe -m pip install -q --disable-pip-version-check uv
if not exist .uv\Scripts\uv.exe goto failed
echo [2/3] Downloading Python 3.13 and libraries. This can take several minutes...
.uv\Scripts\uv.exe venv --clear --managed-python --python cpython-3.13-windows-x86_64 .venv
if errorlevel 1 goto failed
.uv\Scripts\uv.exe pip install --python "%VPY%" -r requirements.txt
if errorlevel 1 goto failed
"%VPY%" -c "import onnxruntime" >nul 2>nul
if errorlevel 1 (
  echo.
  echo NOTE: Text extraction needs Microsoft Visual C++. Install it, then run start.bat again:
  echo https://aka.ms/vs/17/release/vc_redist.x64.exe
  echo Reading books works without it.
  echo.
)

:ready
if exist app\dist\index.html goto model
pushd app
call npm ci && call npm run build
popd

:model
echo [3/3] Starting. The app opens in your browser.
echo The text extraction model (about 290 MB) downloads in the background the first time.

:run
"%VPY%" -m server %*
pause
exit /b

:nopython
echo Python was not found. Install it, then run start.bat again: https://www.python.org/downloads/
pause
exit /b 1

:failed
echo.
echo Setup failed. Check the internet connection, then run start.bat again.
pause
exit /b 1
