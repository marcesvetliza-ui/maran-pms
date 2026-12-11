@echo off
if not exist "%~dp0Conector.ps1" (
 echo Extrae TODOS los archivos del ZIP y abre Instalar.cmd desde la carpeta extraida.
 pause
 exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Conector.ps1" -Install
pause
