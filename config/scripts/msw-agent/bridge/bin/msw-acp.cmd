@echo off
setlocal
set "MSW_NODE=%LOCALAPPDATA%\Programs\MSW Agent\resources\node\node.exe"
if not exist "%MSW_NODE%" set "MSW_NODE=node"
"%MSW_NODE%" "%~dp0..\src\msw-acp.mjs" %*
