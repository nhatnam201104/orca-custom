@echo off
rem Run-only setup for the MSW Agent bridge. Needs only the MSW Agent desktop app:
rem it runs on MSW's bundled node.exe, so no Node, Bun, Visual Studio or pnpm is required.
setlocal
set "MSW_RES=%MSW_AGENT_RESOURCES%"
if not defined MSW_RES set "MSW_RES=%LOCALAPPDATA%\Programs\MSW Agent\resources"
set "MSW_NODE=%MSW_RES%\node\node.exe"
if not exist "%MSW_NODE%" (
  echo ERROR: MSW Agent is not installed ^(no "%MSW_NODE%"^).
  echo Install the MSW Agent desktop app and sign in once, then run this again.
  exit /b 1
)
"%MSW_NODE%" "%~dp0bridge\scripts\setup-bridge.mjs" %*
exit /b %ERRORLEVEL%
