@echo off
rem Installs the pinned Node, Bun and pnpm into a per-user folder (never the system ones).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0bootstrap-toolchain.ps1" %*
exit /b %ERRORLEVEL%
