@echo off
setlocal
set "gpu_pulse_node="

for /f "delims=" %%I in ('where.exe node.exe 2^>nul') do call :try_node "%%I"
call :try_node "%ProgramFiles%\nodejs\node.exe"
if defined CODEX_MCP_NODE_PATH call :try_node "%CODEX_MCP_NODE_PATH%"
if defined gpu_pulse_node goto run

rem Find the installed Codex runtime without relying on Codex's PATH.
for /f "delims=" %%I in ('powershell.exe -NoProfile -NonInteractive -Command "Get-AppxPackage -Name OpenAI.Codex* -ErrorAction Ignore | Sort-Object Version -Descending | Select-Object -ExpandProperty InstallLocation" 2^>nul') do (
    call :try_node "%%I\dependencies\node\bin\node.exe"
    call :try_node "%%I\app\resources\cua_node\bin\node.exe"
)
if defined gpu_pulse_node goto run

>&2 echo GPU Pulse requires Node.js 20 or newer. Install Node.js LTS with:
>&2 echo   winget install --id OpenJS.NodeJS.LTS -e
exit /b 1

:run
"%gpu_pulse_node%" "%~dp0gpu-tui.mjs" %*
exit /b %errorlevel%

:try_node
if defined gpu_pulse_node exit /b
if not exist "%~1" exit /b
for /f "tokens=1 delims=v." %%V in ('"%~1" --version 2^>nul') do (
    if %%V GEQ 20 set "gpu_pulse_node=%~1"
)
exit /b
