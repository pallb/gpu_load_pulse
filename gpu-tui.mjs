#!/usr/bin/env node
import { hostname } from 'node:os';
import { emitKeypressEvents } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { render, renderSplash } from './dashboard.mjs';
import { createProcessReader, measureProcesses, readGpus, readSystem } from './telemetry.mjs';

const intervals = [500, 1000, 2000, 5000];
const sorts = ['cpu', 'rss', 'pid', 'name'];
const gpuSorts = ['gpu', 'vram', 'pid', 'name'];
const windows = process.platform === 'win32';
const gpuCounterMessage = windows ? 'Windows GPU counters unavailable' : 'NVIDIA process monitoring unavailable';
const maxHistory = 60;
const splashDuration = 2000;
const clearStyles = /\x1b\[[\d;]*m/g;
const args = process.argv.slice(2);

if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
  console.log('GPU Pulse\n\n  gpu-pulse                             Live dashboard\n  gpu-pulse --snapshot                  CPU process snapshot\n  gpu-pulse --snapshot --gpu-processes  GPU process snapshot');
} else if (args[0] === '--snapshot' && (args.length === 1 || args.length === 2 && args[1] === '--gpu-processes')) {
  await snapshot(args.includes('--gpu-processes'));
} else if (args.length) {
  console.error('Usage: gpu-pulse [--snapshot [--gpu-processes] | --help]');
  process.exitCode = 1;
} else if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('Run GPU Pulse in an interactive terminal, or pass --snapshot.');
  process.exitCode = 1;
} else {
  dashboard();
}

function createMonitor(gpuView = false) {
  const state = {
    host: hostname(), system: readSystem(), gpus: [], gpuIndex: 0, gpuStatus: 'Detecting NVIDIA GPUs…',
    history: new Map(), processes: [], processStatus: 'Collecting processes…',
    gpuView, windows, gpuProcesses: [], gpuProcessStatus: 'Collecting GPU processes…',
    sort: gpuView ? 'gpu' : 'cpu', direction: -1, offset: 0, filter: '', filtering: false,
    paused: false, interval: 1000, updated: null,
  };
  const worker = createProcessReader();
  let previousProcesses;
  let previousSystem = state.system.counters;
  let generation = 0;

  function resetCounters() {
    generation++;
    previousProcesses = undefined;
    previousSystem = undefined;
  }

  async function sample() {
    const samplingGeneration = generation;
    const system = readSystem(previousSystem);
    const includeGpu = state.gpuView;
    const timestamp = performance.now();
    const [graphics, tasks] = await Promise.allSettled([
      readGpus(), worker.read(includeGpu),
    ]);
    if (samplingGeneration !== generation) return;

    state.system = system;
    previousSystem = system.counters;
    if (graphics.status === 'fulfilled') {
      const selected = state.gpus[state.gpuIndex]?.id;
      state.gpus = graphics.value;
      state.gpuIndex = Math.max(0, state.gpus.findIndex(gpu => gpu.id === selected));
      for (const gpu of state.gpus) {
        const history = state.history.get(gpu.id) ?? [];
        history.push(gpu.load);
        if (history.length > maxHistory) history.shift();
        state.history.set(gpu.id, history);
      }
    } else {
      state.gpus = [];
      state.gpuIndex = 0;
      state.gpuStatus = graphics.reason.code === 'ENOENT' ? 'nvidia-smi was not found' : 'NVIDIA telemetry unavailable';
    }
    if (tasks.status === 'fulfilled') {
      const { processes: rows, gpuProcesses } = tasks.value;
      const result = measureProcesses(rows, previousProcesses, timestamp, system.cores);
      previousProcesses = result.previous;
      state.processes = result.processes;
      state.processStatus = '';
      if (includeGpu) {
        state.gpuProcesses = gpuProcesses ?? [];
        state.gpuProcessStatus = gpuProcesses ? '' : gpuCounterMessage;
      }
    } else {
      previousProcesses = undefined;
      state.processes = [];
      state.processStatus = 'Process data unavailable';
      if (includeGpu) {
        state.gpuProcesses = [];
        state.gpuProcessStatus = gpuCounterMessage;
      }
    }
    state.updated = new Date();
  }

  function close() {
    resetCounters();
    worker.close();
  }

  return { state, sample, resetCounters, close };
}

async function snapshot(gpuView) {
  const monitor = createMonitor(gpuView);
  try {
    await monitor.sample();
    await delay(600);
    await monitor.sample();
    const frame = render(monitor.state, 121, 30);
    console.log(frame.lines.map(line => line.replace(clearStyles, '').trimEnd()).join('\n'));
  } finally {
    monitor.close();
  }
}

function dashboard() {
  const { stdin, stdout } = process;
  const monitor = createMonitor();
  const { state } = monitor;
  let timer;
  let running = false;
  let closed = false;
  let capacity = 1;
  let previousFilter = '';
  let splashStarted;
  let splashFrames;
  let splashDeadline;

  function draw() {
    if (closed) return;
    const columns = stdout.columns || 80;
    const rows = stdout.rows || 24;
    const progress = (performance.now() - splashStarted) / splashDuration;
    let lines;
    if (progress < 1) {
      lines = renderSplash(columns, rows, progress);
    } else {
      const frame = render(state, columns, rows);
      capacity = frame.capacity;
      lines = frame.lines;
    }
    stdout.write(`\x1b[H${lines.map(line => `${line}\x1b[K`).join('\r\n')}\x1b[J`);
  }

  function schedule(wait) {
    clearTimeout(timer);
    if (!closed && !state.paused && !running) timer = setTimeout(refresh, wait);
  }

  async function refresh() {
    running = true;
    const started = performance.now();
    try {
      await monitor.sample();
      draw();
    } catch (error) {
      quit();
      console.error(`GPU Pulse: ${error.message}`);
      process.exitCode = 1;
    } finally {
      running = false;
      schedule(Math.max(0, state.interval - (performance.now() - started)));
    }
  }

  function quit() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    clearInterval(splashFrames);
    clearTimeout(splashDeadline);
    monitor.close();
    stdin.off('keypress', keypress);
    stdout.off('resize', draw);
    stdin.setRawMode(false);
    stdin.pause();
    stdout.write('\x1b[0m\x1b[?25h\x1b[?1049l');
  }

  function keypress(input, key) {
    if (key.ctrl && key.name === 'c') return quit();
    if (performance.now() - splashStarted < splashDuration) {
      if (key.name === 'q') quit();
      return;
    }
    if (state.filtering) {
      if (key.name === 'escape') {
        state.filter = previousFilter;
        state.filtering = false;
      } else if (key.name === 'return') {
        state.filtering = false;
      } else if (key.name === 'backspace') {
        state.filter = [...state.filter].slice(0, -1).join('');
      } else if (!key.ctrl && !key.meta && input && !/[\p{Cc}\p{Cf}]/u.test(input)) {
        state.filter = [...state.filter, ...input].slice(0, 80).join('');
      }
      state.offset = 0;
    } else if (input === '/') {
      previousFilter = state.filter;
      state.filtering = true;
    } else if (key.name === 'escape') {
      state.filter = '';
      state.offset = 0;
    } else if (input === '[' || input === ']') {
      const index = intervals.indexOf(state.interval) + (input === '[' ? -1 : 1);
      state.interval = intervals[Math.max(0, Math.min(intervals.length - 1, index))];
      schedule(state.interval);
    } else {
      switch (key.name) {
        case 'q': return quit();
        case 'space':
        case 'p':
          state.paused = !state.paused;
          monitor.resetCounters();
          schedule(0);
          break;
        case 'tab':
          if (state.gpus.length) state.gpuIndex = (state.gpuIndex + 1) % state.gpus.length;
          break;
        case 'g':
          state.gpuView = !state.gpuView;
          state.sort = state.gpuView ? 'gpu' : 'cpu';
          state.direction = -1;
          state.offset = 0;
          schedule(0);
          break;
        case 's': {
          const order = state.gpuView ? gpuSorts : sorts;
          state.sort = order[(order.indexOf(state.sort) + 1) % order.length];
          state.direction = ['pid', 'name'].includes(state.sort) ? 1 : -1;
          state.offset = 0;
          break;
        }
        case 'r': state.direction *= -1; state.offset = 0; break;
        case 'up': state.offset--; break;
        case 'down': state.offset++; break;
        case 'pageup': state.offset -= capacity; break;
        case 'pagedown': state.offset += capacity; break;
        case 'home': state.offset = 0; break;
        case 'end': state.offset = (state.gpuView ? state.gpuProcesses : state.processes).length; break;
        default: return;
      }
    }
    draw();
  }

  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.on('keypress', keypress);
  stdout.on('resize', draw);
  process.once('SIGINT', quit);
  process.once('SIGTERM', quit);
  stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J');
  splashStarted = performance.now();
  draw();
  splashFrames = setInterval(draw, 50);
  splashDeadline = setTimeout(() => {
    clearInterval(splashFrames);
    draw();
  }, splashDuration);
  schedule(0);
}
