import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { getconfPath, nvidiaSmiPath } from './tool-paths.mjs';

const exec = promisify(execFile);
const engines = [['sm', 'SM'], ['enc', 'Encode'], ['dec', 'Decode'], ['jpg', 'JPEG'], ['ofa', 'Optical Flow']];

export function parseLinuxProcess(pid, stat, ticks, pageSize) {
  const open = stat.indexOf('(');
  const close = stat.lastIndexOf(')');
  if (open < 0 || close <= open) return null;
  const fields = stat.slice(close + 1).trim().split(/\s+/);
  // After the process name, the remaining fields start at field 3 of proc_pid_stat(5).
  const cpuTime = (Number(fields[11]) + Number(fields[12])) / ticks;
  const rss = Number(fields[21]) * pageSize;
  if (!Number.isFinite(cpuTime) || !Number.isFinite(rss) || !/^\d+$/.test(fields[19])) return null;
  return { pid, name: stat.slice(open + 1, close), cpuTime, rss: Math.max(0, rss), started: fields[19] };
}

export function parseNvidiaPmon(stdout, processes) {
  const names = new Map(processes.map(row => [row.pid, row.name]));
  const rows = new Map();
  let columns;

  for (const line of stdout.trim().split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields[0] === '#' && fields[1] === 'gpu' && fields[2] === 'pid') {
      columns = new Map(fields.slice(1).map((label, index) => [label, index]));
      continue;
    }
    if (!columns || !/^\d+$/.test(fields[0]) || !/^[1-9]\d*$/.test(fields[1])) continue;

    const pid = Number(fields[1]);
    let row = rows.get(pid);
    if (!row) {
      const command = fields.slice(columns.get('command') ?? fields.length).join(' ');
      row = { pid, name: names.get(pid) ?? (command || '(unavailable)'), gpu: null, engine: '', vram: null };
      rows.set(pid, row);
    }
    for (const [field, label] of engines) {
      const value = fields[columns.get(field)];
      if (!/^\d+$/.test(value)) continue;
      const usage = Math.min(100, Number(value));
      if (row.gpu == null || usage > row.gpu) {
        row.gpu = usage;
        row.engine = usage > 0 ? label : '';
      }
    }
    const fb = fields[columns.get('fb')];
    if (/^\d+$/.test(fb)) row.vram = (row.vram ?? 0) + Number(fb) * 1024 ** 2;
  }

  return columns ? [...rows.values()] : null;
}

async function readConstant(name) {
  const executable = getconfPath();
  const { stdout } = await exec(executable, [name], { cwd: dirname(executable), timeout: 1500 });
  const result = Number(stdout.trim());
  if (!Number.isSafeInteger(result) || result <= 0) throw new Error(`Invalid ${name} from getconf`);
  return result;
}

export function createLinuxProcessReader() {
  let constants;
  const controller = new AbortController();

  async function read(includeGpu = false) {
    constants ??= Promise.all([readConstant('CLK_TCK'), readConstant('PAGESIZE')]).catch(error => {
      constants = undefined;
      throw error;
    });
    const [[ticks, pageSize], entries] = await Promise.all([constants, readdir('/proc')]);
    const pmon = includeGpu ? readPmon(controller.signal).catch(() => null) : null;
    const samples = await Promise.all(entries.filter(entry => /^[1-9]\d*$/.test(entry)).map(async entry => {
      const stat = await readFile(`/proc/${entry}/stat`, { encoding: 'utf8', signal: controller.signal }).catch(() => null);
      return stat && parseLinuxProcess(Number(entry), stat, ticks, pageSize);
    }));
    const processes = samples.filter(Boolean);
    const stdout = await pmon;
    return { processes, gpuProcesses: stdout == null ? null : parseNvidiaPmon(stdout, processes) };
  }

  return { read, close: () => controller.abort() };
}

async function readPmon(signal) {
  const executable = nvidiaSmiPath();
  const { stdout } = await exec(executable, ['pmon', '-c', '1', '-s', 'um'], {
    cwd: dirname(executable), timeout: 3500, signal,
  });
  return stdout;
}
