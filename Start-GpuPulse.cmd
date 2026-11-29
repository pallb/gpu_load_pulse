@echo off
setlocal
set "gpu_pulse_node_exe="
set "gpu_pulse_entry=%~dp0gpu-tui.mjs"

if defined GPU_PULSE_NODE (
    call :try_node "%GPU_PULSE_NODE%"
    if defined gpu_pulse_node_exe goto run
    >&2 echo GPU_PULSE_NODE must point to an absolute path to Node.js 20 or newer.
    exit /b 1
)

call :try_node "%ProgramW6432%\nodejs\node.exe"
call :try_node "%ProgramFiles%\nodejs\node.exe"
if defined gpu_pulse_node_exe goto run

rem Find the registered Codex runtime using Windows PowerShell from System32.
set "gpu_pulse_powershell=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
for %%I in ("%gpu_pulse_powershell%") do if /i not "%gpu_pulse_powershell%"=="%%~fI" goto missing
if not exist "%gpu_pulse_powershell%" goto missing
for %%I in ("%gpu_pulse_powershell%") do set "gpu_pulse_tool_dir=%%~dpI"
pushd "%gpu_pulse_tool_dir%"
if errorlevel 1 goto missing
for /f "delims=" %%I in ('.\powershell.exe -NoProfile -NonInteractive -Command "$packages = Get-AppxPackage -Name OpenAI.Codex* -ErrorAction Ignore; $packages.InstallLocation" 2^>nul') do (
    call :try_node "%%I\dependencies\node\bin\node.exe"
    call :try_node "%%I\app\resources\cua_node\bin\node.exe"
)
popd
if defined gpu_pulse_node_exe goto run

:missing
>&2 echo GPU Pulse requires Node.js 20 or newer. Install Node.js LTS with:
>&2 echo   winget install --id OpenJS.NodeJS.LTS -e
>&2 echo For a custom installation, set GPU_PULSE_NODE to the full path to node.exe.
exit /b 1

:run
for %%I in ("%gpu_pulse_node_exe%") do set "gpu_pulse_tool_dir=%%~dpI"
pushd "%gpu_pulse_tool_dir%"
if errorlevel 1 exit /b 1
"%gpu_pulse_node_exe%" "%gpu_pulse_entry%" %*
set "gpu_pulse_exit=%errorlevel%"
popd
exit /b %gpu_pulse_exit%

:try_node
if defined gpu_pulse_node_exe exit /b
if /i not "%~1"=="%~f1" exit /b
if not exist "%~1" exit /b
pushd "%~dp1"
if errorlevel 1 exit /b 1
for /f "tokens=1 delims=v." %%V in ('"%~1" --version 2^>nul') do (
    if %%V GEQ 20 set "gpu_pulse_node_exe=%~1"
)
popd
exit /b
