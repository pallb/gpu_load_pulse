# GPU Pulse

GPU Pulse is a live terminal dashboard for Windows and Linux. It shows NVIDIA GPU load, dedicated VRAM, temperature, power, fan speed, graphics clock, and memory-controller activity alongside system CPU and RAM. The CPU process view reports CPU usage as a share of the whole machine and memory as the resident set.

## Install the prerequisites

Use a supported Node.js LTS release, version 20 or later. npm is included with the official Node.js distribution and is used only to install the optional `gpu-pulse` command. Git is used to clone the source.

### Windows PowerShell

```powershell
winget install --id OpenJS.NodeJS.LTS --exact
winget install --id Git.Git --exact
```

Open a new PowerShell window and verify the tools. If WinGet is unavailable, use the [official Node.js LTS installer](https://nodejs.org/en/download) and [Git for Windows installer](https://git-scm.com/install/windows).

```powershell
node --version
npm.cmd --version
git --version
```

### Linux

On Debian or Ubuntu, use APT.

```sh
sudo apt update
sudo apt install nodejs npm git
```

On Fedora, use DNF.

```sh
sudo dnf install nodejs npm git
```

```sh
node --version
npm --version
git --version
```

## Review and run from GitHub

Inspect the checkout on GitHub or locally before running it. `gpu-tui.mjs` is the entry point, `dashboard.mjs` draws the terminal, and `telemetry.mjs` and `linux-telemetry.mjs` read local system and GPU counters. GPU Pulse has no npm dependencies or install hooks.

```sh
git clone https://github.com/pallb/gpu_load_pulse.git
cd gpu_load_pulse
git log -1 --oneline
```

These commands run the reviewed checkout in PowerShell or a Linux terminal.

```sh
node gpu-tui.mjs --snapshot
node gpu-tui.mjs
```

On Windows, `./Start-GpuPulse.cmd` can also launch from a standard Node.js installation or a registered Codex desktop runtime. For a custom installation, set `GPU_PULSE_NODE` to the absolute path to `node.exe` before running the launcher. The npm-generated command uses npm's standard launcher and its Node.js lookup rules.

### Optional command on your PATH

In PowerShell, install from the local checkout using npm's `.cmd` launcher.

```powershell
npm.cmd install --global --ignore-scripts .
gpu-pulse.cmd
```

In Linux, install under your user account. To keep the command available in new terminals, add the `PATH` export to your shell profile.

```sh
npm install --global --ignore-scripts --prefix "$HOME/.local" .
export PATH="$HOME/.local/bin:$PATH"
gpu-pulse
```

To install directly from a specific, reviewed GitHub release, use the same install command and replace `.` with `'github:pallb/gpu_load_pulse#TAG'`, substituting the release tag for `TAG`. To update a local install, review the new checkout and repeat the install command.

## Use the dashboard

GPU readings require a working NVIDIA driver. Run `nvidia-smi` in the same terminal to check that the driver can see your GPU. CPU, RAM, and system processes remain available when GPU telemetry is unavailable.

```sh
nvidia-smi
```

GPU Pulse looks for helper executables in standard system and vendor directories. For a custom driver location, set `GPU_PULSE_NVIDIA_SMI` to the absolute path to the NVIDIA executable. Linux users with a custom `getconf` location can set `GPU_PULSE_GETCONF` to its absolute path.

Use a window at least 48 columns wide and 24 rows tall. Widen to 80 columns for the rolling GPU history chart. GPU readings the driver cannot supply show a dash. CPU percentages appear after the second sample.

Press `G` to see which processes are using the GPU. On Windows, the table covers all Windows GPU adapters. Widen to 63 columns to see shared GPU memory. Memory allocations can be shared by several processes, so the rows may add up to more than the adapter's total. On Linux, the table uses `nvidia-smi pmon` on supported NVIDIA cards and drivers. It shows the busiest reported engine and framebuffer usage when available. [Windows GPU counters](https://devblogs.microsoft.com/directx/gpus-in-the-task-manager/) · [NVIDIA process monitoring](https://docs.nvidia.com/deploy/nvidia-smi/index.html#process-monitoring)

WSL can expose fewer NVIDIA counters than native Linux, including per-process GPU activity. [NVIDIA's WSL limitations](https://docs.nvidia.com/cuda/wsl-user-guide/index.html#features-not-yet-supported)

| Key | Action |
| --- | --- |
| `Tab` | Switch to the next GPU |
| `G` | Switch between CPU and GPU process views |
| `Space` or `P` | Pause or resume live sampling |
| `S` | Sort by usage, memory, PID, or name |
| `R` | Reverse the sort order |
| `/` | Filter by process name or PID. Enter applies and Esc cancels |
| `Esc` | Clear an applied filter |
| `↑`, `↓`, `PgUp`, `PgDn`, `Home`, `End` | Move through the process list |
| `[` and `]` | Change the refresh interval between 0.5, 1, 2, and 5 seconds |
| `Q` or `Ctrl+C` | Quit |

Print a one-time snapshot from a script or a terminal without interactive input.

```sh
node gpu-tui.mjs --snapshot
node gpu-tui.mjs --snapshot --gpu-processes
```
