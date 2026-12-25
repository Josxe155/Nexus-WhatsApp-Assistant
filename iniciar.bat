@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Falta Node.js 24.12 o más nuevo. Descárgalo de https://nodejs.org
  pause
  exit /b 1
)
where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo Falta ffmpeg. Instálalo con: winget install Gyan.FFmpeg
  echo Después cierra esta ventana y abre iniciar.bat otra vez.
  pause
  exit /b 1
)

where instaloader >nul 2>nul
if errorlevel 1 if not defined INSTALOADER_PATH echo Opcional: para stickers desde links de Instagram instala instaloader con: pip install instaloader

node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>24||(a===24&&b>=12)?0:1)"
if errorlevel 1 (
  echo Se necesita Node.js 24.12 o más nuevo. Descárgalo de https://nodejs.org
  pause
  exit /b 1
)


node -e "const d=Object.keys(require('./package.json').dependencies||{});process.exit(d.some(x=>!require('fs').existsSync('node_modules/'+x+'/package.json'))?1:0)"
if errorlevel 1 (
  echo Instalando dependencias...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo No se pudieron instalar las dependencias. Revisa tu internet.
    pause
    exit /b 1
  )
)

:loop
node index.js
echo El bot se cerró. Reiniciando en 5 s. Cierra la ventana para salir.
timeout /t 5 /nobreak >nul
goto loop
