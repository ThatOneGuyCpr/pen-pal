@echo off
cd /d "%~dp0"
title Build Pen Pal
echo This builds Pen Pal (PenPal.exe and its _internal folder) into this folder. It needs Python on this computer once.
echo (You usually do not need this: each release on GitHub has PenPal-windows.zip.)
echo.

set PY=
where py >nul 2>nul
if %errorlevel%==0 set PY=py -3
if "%PY%"=="" (
  where python >nul 2>nul
  if %errorlevel%==0 set PY=python
)
if "%PY%"=="" goto :nopython

%PY% -m pip install --user --upgrade pywebview pyinstaller
if errorlevel 1 goto :fail
if not exist build mkdir build
%PY% assets\version_info.py build\version_info.txt
%PY% -m PyInstaller --noconfirm --onedir --windowed --noupx --name PenPal --icon "%CD%\assets\penpal.ico" --version-file "%CD%\build\version_info.txt" --add-data "%CD%\public;public" --distpath build\dist --workpath build --specpath build penpal.py
if errorlevel 1 goto :fail
if exist _internal rmdir /s /q _internal
xcopy /e /i /y /q "build\dist\PenPal" "." >nul
if errorlevel 1 goto :fail
if exist build rmdir /s /q build

PenPal.exe --check check.txt
type check.txt
del check.txt

echo.
echo Done. PenPal.exe and its _internal folder are in this folder; keep them together. Because there is a data folder next to it, it uses that folder for your data.
echo If Windows SmartScreen warns about it, choose More info, then Run anyway. That is normal for a program you built yourself.
pause
exit /b 0

:nopython
echo Python was not found. Install it from https://www.python.org/downloads/ and run this again.
pause
exit /b 1

:fail
echo Something went wrong while building. The messages above say what.
pause
exit /b 1
