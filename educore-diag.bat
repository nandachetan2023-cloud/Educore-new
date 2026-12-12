@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul 2>&1
title EduCore - Diagnostic Check
color 0E

:: Repo root = folder this script lives in (quoted assignment, see educore-setup.bat
:: notes: a folder name containing & would split the command without quotes).
set "ROOT=%~dp0"
set "ROOT=%ROOT:~0,-1%"
set "API=%ROOT%\apps\api"
set "WEB=%ROOT%\apps\web"
:: Shared freshness checker (also used by educore-setup.bat).
set "CHECK=%ROOT%\scripts\setup-check.cjs"
set "HAVE_NODE=1"

echo.
echo  =====================================================
echo    EduCore Diagnostics - quick health report
echo    Versions, settings, database, builds, servers.
echo    Read-only: this script changes nothing.
echo  =====================================================
echo.

:: 1 - Node.js / npm / code version
echo  [1/9] Node.js, npm and code version
where node >nul 2>&1
if errorlevel 1 (
  echo        node        : MISSING - run educore-setup.bat to install
  set "HAVE_NODE=0"
) else (
  for /f "tokens=*" %%v in ('node -v') do echo        node        : %%v
)
where npm >nul 2>&1
if errorlevel 1 (
  echo        npm         : MISSING
) else (
  for /f "tokens=*" %%v in ('npm -v') do echo        npm         : %%v
)
set "GITVER="
if exist "%ROOT%\.git" (
  where git >nul 2>&1
  if not errorlevel 1 (
    for /f "delims=" %%v in ('git -C "%ROOT%" log -1 "--format=%%h %%cs %%s" 2^>nul') do set "GITVER=%%v"
    set "DIRTY=0"
    for /f %%c in ('git -C "%ROOT%" status --porcelain 2^>nul ^| find /c /v ""') do set "DIRTY=%%c"
  )
)
if defined GITVER (
  echo        code        : !GITVER!
  if not "!DIRTY!"=="0" echo        local edits : !DIRTY! changed file^(s^) not committed
) else (
  echo        code        : installed package ^(no git history^)
)
echo.

:: 2 - Environment files and required settings (values are never shown)
echo  [2/9] Environment files and settings
call :checkfile "%ROOT%\.env"
call :checkfile "%API%\.env"
call :checkfile "%WEB%\.env.local"
if exist "%ROOT%\.env" if exist "%API%\.env" (
  fc /b "%ROOT%\.env" "%API%\.env" >nul 2>&1
  if errorlevel 1 (
    echo        apps\api\.env differs from the root .env - re-run educore-setup.bat
    echo        ^(Prisma reads apps\api\.env; setup copies the root .env there^)
  )
)
for %%K in (DATABASE_URL JWT_ACCESS_SECRET JWT_REFRESH_SECRET API_URL WEB_URL) do call :checkkey %%K
call :fresh env "new settings"
set "API_ORIGIN=http://localhost:4000"
set "WEB_ORIGIN=http://localhost:3004"
call :readkey API_URL
if defined KEYVAL set "API_ORIGIN=!KEYVAL!"
call :readkey WEB_URL
if defined KEYVAL set "WEB_ORIGIN=!KEYVAL!"
echo        API address : !API_ORIGIN!
echo        Web address : !WEB_ORIGIN!
findstr /b "NEXT_PUBLIC_API_URL=" "%WEB%\.env.local" >nul 2>&1
if not errorlevel 1 echo        WARNING     : apps\web\.env.local sets NEXT_PUBLIC_API_URL - remote logins break
echo.

:: 3 - Database server
echo  [3/9] Database server
set "DBHOST=localhost"
set "DBPORT=5432"
set "DB_REACH=0"
call :readkey DATABASE_URL
if defined KEYVAL (
  set "DBURL=!KEYVAL!"
  for /f "tokens=4 delims=@:" %%C in ("!DBURL!") do if not "%%C"=="" set "DBHOST=%%C"
  for /f "tokens=5 delims=@:" %%C in ("!DBURL!") do for /f "tokens=1 delims=/?" %%D in ("%%C") do if not "%%D"=="" set "DBPORT=%%D"
)
echo        target      : !DBHOST!:!DBPORT!
powershell -NoProfile -NonInteractive -Command "try { $c = New-Object Net.Sockets.TcpClient('!DBHOST!', !DBPORT!); $c.Close(); exit 0 } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
  echo        reach       : FAILED - PostgreSQL not running or wrong host/port
) else (
  echo        reach       : OK ^(port open^)
  set "DB_REACH=1"
)
echo.

:: 4 - Database tables vs schema.prisma
echo  [4/9] Database schema
if "!DB_REACH!"=="0" (
  echo        tables      : not checked - database not reachable
) else (
  call :fresh db "tables      "
)
echo.

:: 5 - Dependencies and Prisma client
echo  [5/9] Dependencies
if exist "%ROOT%\node_modules" (
  set "PKGCOUNT=0"
  for /f %%c in ('dir /b /ad "%ROOT%\node_modules" 2^>nul ^| find /c /v ""') do set "PKGCOUNT=%%c"
  echo        node_modules: present ^(!PKGCOUNT! packages^)
  call :fresh deps "installed   "
) else (
  echo        node_modules: MISSING - run educore-setup.bat
)
if exist "%ROOT%\node_modules\.bin\prisma.cmd" (echo        prisma CLI  : present) else (echo        prisma CLI  : MISSING)
call :fresh prisma "prisma gen  "
echo.

:: 6 - Build outputs
echo  [6/9] Build outputs
call :fresh api "API build   "
if exist "%WEB%\.next\BUILD_ID" (
  call :fresh web "Web build   "
) else (
  if exist "%WEB%\.next-runtime-dev" (
    echo        Web build   : dev build only ^(.next-runtime-dev^) - setup builds production
  ) else (
    echo        Web build   : MISSING - run educore-setup.bat
  )
)
if exist "%WEB%\public\brand\logo.svg" (echo        Brand logo  : present) else (echo        Brand logo  : MISSING - apps\web\public\brand\logo.svg)
if exist "%WEB%\public\brand\favicon.ico" (echo        Favicon     : present) else (echo        Favicon     : MISSING - apps\web\public\brand\favicon.ico)
echo.

:: 7 - Ports / running servers
echo  [7/9] Servers / ports
call :portstat "API server  " 4000
call :portstat "Web server  " 3004
echo.

:: 8 - API health
echo  [8/9] API health  ^(!API_ORIGIN!/api/health^)
where curl >nul 2>&1
if errorlevel 1 (
  echo        curl not found - open !API_ORIGIN!/api/health in a browser
) else (
  set "body="
  curl -sf -m 5 "!API_ORIGIN!/api/health" >"%TEMP%\educore_health.txt" 2>nul
  if errorlevel 1 (
    echo        /api/health : NOT RESPONDING - check the "EduCore API" window for errors
  ) else (
    set /p body=<"%TEMP%\educore_health.txt"
    echo        /api/health : OK - !body!
  )
  del "%TEMP%\educore_health.txt" >nul 2>&1
)
echo.

:: 9 - Website
echo  [9/9] Website  ^(!WEB_ORIGIN!^)
where curl >nul 2>&1
if errorlevel 1 (
  echo        curl not found - open !WEB_ORIGIN! in a browser
) else (
  set "WEBCODE="
  curl -s -o nul -m 20 -w "%%{http_code}" "!WEB_ORIGIN!/" >"%TEMP%\educore_web.txt" 2>nul
  set /p WEBCODE=<"%TEMP%\educore_web.txt"
  del "%TEMP%\educore_web.txt" >nul 2>&1
  if "!WEBCODE!"=="200" (
    echo        home page   : OK ^(HTTP 200^)
  ) else (
    if "!WEBCODE!"=="000" (
      echo        home page   : NOT RESPONDING - check the "EduCore Web" window
    ) else (
      echo        home page   : HTTP !WEBCODE! - check the "EduCore Web" window
    )
  )
)
echo.

echo  =====================================================
echo    Report done. MISSING / OUT OF DATE / FAILED lines
echo    are fixed by re-running educore-setup.bat; send the
echo    whole report when asking for help.
echo  =====================================================
echo.
pause
exit /b 0

:: Prints "present" / "MISSING" for a file.
:checkfile
if exist %1 (echo        %~1 : present) else (echo        %~1 : MISSING)
exit /b 0

:: Reads KEY from the root .env into KEYVAL (quotes stripped).
:readkey
set "KEYVAL="
for /f "tokens=1* delims==" %%A in ('findstr /b "%1=" "%ROOT%\.env" 2^>nul') do set "KEYVAL=%%B"
if defined KEYVAL set "KEYVAL=!KEYVAL:"=!"
exit /b 0

:: Reports whether a required .env key has a value - never prints the value.
:checkkey
call :readkey %1
set "PAD=%1                    "
if defined KEYVAL (
  echo        !PAD:~0,19!: set
) else (
  echo        !PAD:~0,19!: MISSING or empty - add it to the root .env
)
exit /b 0

:: Runs one check from scripts\setup-check.cjs and prints its result.
:fresh
set "LABEL=%~2"
if "%HAVE_NODE%"=="0" (
  echo        !LABEL!: not checked - Node.js missing
  exit /b 0
)
if not exist "%CHECK%" (
  echo        !LABEL!: not checked - scripts\setup-check.cjs missing ^(older package^)
  exit /b 0
)
set "RESULT="
node "%CHECK%" %1 >"%TEMP%\educore_check.txt" 2>nul
set /p RESULT=<"%TEMP%\educore_check.txt"
del "%TEMP%\educore_check.txt" >nul 2>&1
echo        !LABEL!: !RESULT!
exit /b 0

:portstat
powershell -NoProfile -NonInteractive -Command "$l = Get-NetTCPConnection -LocalPort %2 -State Listen -ErrorAction SilentlyContinue; if($l){ Write-Host '       %~1: port %2 LISTENING (server running)' } else { Write-Host '       %~1: port %2 not listening (server stopped)' }"
exit /b 0
