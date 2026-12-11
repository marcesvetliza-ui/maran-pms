@echo off
if not exist "%~dp0Actualizar.ps1" (
 echo Extrae TODOS los archivos del ZIP y abre Actualizar.cmd desde la carpeta extraida.
 pause
 exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Actualizar.ps1"
pause
