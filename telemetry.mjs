import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import os from 'node:os';
import { createLinuxProcessReader } from './linux-telemetry.mjs';
import { nvidiaSmiPath, windowsPowerShellPath } from './tool-paths.mjs';

const exec = promisify(execFile);
const gpuFields = [
  'index', 'name', 'driver_version', 'utilization.gpu', 'utilization.memory',
  'memory.used', 'memory.total', 'temperature.gpu', 'power.draw', 'power.limit',
  'fan.speed', 'clocks.gr',
];

export async function readGpus() {
  const executable = nvidiaSmiPath();
  const { stdout } = await exec(executable, [
    `--query-gpu=${gpuFields.join(',')}`, '--format=csv,noheader,nounits',
  ], { cwd: dirname(executable), windowsHide: true, timeout: 3500 });
  const devices = stdout.trim().split(/\r?\n/).map(line => {
    const fields = line.split(',').map(value => value.trim());
    const [id, name, driver, load, memoryLoad, used, total, temperature,
      power, powerLimit, fan, clock] = fields;
    if (fields.length !== gpuFields.length || !/^\d+$/.test(id)) return null;
    const number = value => value && Number.isFinite(Number(value)) ? Number(value) : null;
    return {
      id, name, driver, load: number(load), memoryLoad: number(memoryLoad),
      used: number(used), total: number(total), temperature: number(temperature),
      power: number(power), powerLimit: number(powerLimit), fan: number(fan), clock: number(clock),
    };
  }).filter(Boolean);
  if (!devices.length) throw new Error('No NVIDIA GPU detected');
  return devices;
}

export function readSystem(previous) {
  const cores = os.cpus();
  let total = 0;
  let idle = 0;
  for (const { times } of cores) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  const elapsed = total - (previous?.total ?? total);
  const idleDelta = idle - (previous?.idle ?? idle);
  const memory = os.totalmem();
  return {
    counters: { total, idle },
    cpu: elapsed > 0 ? Math.max(0, Math.min(100, 100 * (1 - idleDelta / elapsed))) : null,
    cores: cores.length || os.availableParallelism(),
    memory, used: memory - os.freemem(),
    uptime: os.uptime(),
  };
}

const processScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
while ($null -ne ($request = [Console]::ReadLine())) {
  try {
    $processes = @(Get-Process -ErrorAction SilentlyContinue | ForEach-Object {
      if ($_.Id -gt 0) {
        $started = $null
        try { $started = $_.StartTime.ToFileTimeUtc().ToString() } catch {}
        [PSCustomObject]@{
          pid = $_.Id
          name = $_.ProcessName
          cpuTime = $_.CPU
          rss = $_.WorkingSet64
          started = $started
        }
      }
    })
    $sample = @{ processes = $processes; engines = $null; memory = $null }
    if ($request -eq 'gpu') {
      try {
        $sample.engines = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine |
          Select-Object Name, UtilizationPercentage)
      } catch {}
      try {
        $sample.memory = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory |
          Select-Object Name, DedicatedUsage, SharedUsage)
      } catch {}
    }
    $json = ConvertTo-Json -InputObject $sample -Depth 4 -Compress
    [Console]::WriteLine($json)
  } catch {
    [Console]::WriteLine('null')
  }
}
`;

export function createProcessReader() {
  if (process.platform === 'linux') return createLinuxProcessReader();

  let child;
  let pending;

  function finish(error, rows) {
    if (!pending) return;
    const { resolve, reject, timer } = pending;
    pending = undefined;
    clearTimeout(timer);
    if (error) reject(error);
    else resolve(rows);
  }

  function close() {
    const worker = child;
    child = undefined;
    finish(new Error('Process collector closed'));
    worker?.kill();
  }

  function open() {
    const executable = windowsPowerShellPath();
    const worker = spawn(executable, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(processScript, 'utf16le').toString('base64'),
    ], { cwd: dirname(executable), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child = worker;
    worker.stdout.setEncoding('utf8');
    const lines = createInterface({ input: worker.stdout, crlfDelay: Infinity });
    const fail = error => {
      if (child !== worker) return;
      finish(error);
      close();
    };
    lines.on('line', line => {
      if (child !== worker || !pending) return;
      try {
        const sample = JSON.parse(line.replace(/^\uFEFF/, ''));
        if (!Array.isArray(sample?.processes)) throw new Error('Process list unavailable');
        const { processes, engines, memory } = sample;
        const gpuProcesses = engines || memory ? measureGpuProcesses(processes, engines, memory) : null;
        finish(null, { processes, gpuProcesses });
      } catch (error) {
        fail(error);
      }
    });
    worker.on('error', fail);
    worker.stdin.on('error', fail);
    worker.on('close', () => fail(new Error('Process collector exited')));
  }

  async function read(includeGpu = false) {
    if (process.platform !== 'win32') throw new Error('Process collector unavailable on this platform');
    if (pending) throw new Error('Process collection already in progress');
    if (!child) open();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        finish(new Error('Process collection timed out'));
        close();
      }, 4500);
      pending = { resolve, reject, timer };
      child.stdin.write(includeGpu ? 'gpu\n' : '\n');
    });
  }

  return { read, close };
}

export function measureGpuProcesses(processes, engines, memory) {
  const names = new Map(processes.map(row => [row.pid, row.name]));
  const rows = new Map();

  function getRow(pid) {
    if (!rows.has(pid)) {
      rows.set(pid, { pid, name: names.get(pid) ?? '(unavailable)', gpu: null, engine: '', vram: null, shared: null });
    }
    return rows.get(pid);
  }

  for (const sample of engines ?? []) {
    const match = /^pid_(\d+)_.*_engtype_(.+)$/.exec(sample.Name);
    if (!match || Number(match[1]) === 0 || sample.UtilizationPercentage == null) continue;
    const gpu = Math.min(100, Number(sample.UtilizationPercentage));
    if (!Number.isFinite(gpu) || gpu < 0) continue;
    const row = getRow(Number(match[1]));
    if (row.gpu == null || gpu > row.gpu) {
      row.gpu = gpu;
      row.engine = gpu > 0 ? match[2].replace(/_/g, ' ') : '';
    }
  }

  for (const sample of memory ?? []) {
    const match = /^pid_(\d+)_/.exec(sample.Name);
    if (!match || Number(match[1]) === 0) continue;
    const row = getRow(Number(match[1]));
    if (sample.DedicatedUsage != null) row.vram = (row.vram ?? 0) + Number(sample.DedicatedUsage);
    if (sample.SharedUsage != null) row.shared = (row.shared ?? 0) + Number(sample.SharedUsage);
  }

  return [...rows.values()].filter(row => row.gpu > 0 || row.vram > 0 || row.shared > 0);
}

export function measureProcesses(rows, previous, timestamp, cores) {
  const elapsed = (timestamp - (previous?.timestamp ?? timestamp)) / 1000;
  const counters = new Map();
  const processes = rows.map(row => {
    const old = previous?.counters.get(row.pid);
    const sameProcess = old && old.name === row.name && old.started === row.started;
    const delta = sameProcess && row.cpuTime != null && old.cpuTime != null
      ? row.cpuTime - old.cpuTime : null;
    counters.set(row.pid, row);
    return {
      pid: row.pid, name: row.name, rss: row.rss,
      cpu: elapsed > 0 && delta != null && delta >= 0 && sameProcess
        ? Math.min(100, 100 * delta / elapsed / cores) : null,
    };
  });
  return { processes, previous: { counters, timestamp } };
}
