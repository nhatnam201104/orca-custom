@echo off
rem One-shot from-source setup: toolchain + pnpm install + bridge + shim + self-check.
rem For a run-only machine that installs the prebuilt Orca installer, use setup-bridge.cmd instead.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
exit /b %ERRORLEVEL%
