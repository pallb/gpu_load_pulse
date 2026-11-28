const reset = '\x1b[0m';
const ink = {
  bright: '\x1b[38;5;255m', text: '\x1b[38;5;252m', muted: '\x1b[38;5;247m',
  line: '\x1b[38;5;60m', cyan: '\x1b[38;5;51m', blue: '\x1b[38;5;75m',
  violet: '\x1b[38;5;147m', green: '\x1b[38;5;84m', amber: '\x1b[38;5;221m',
  pink: '\x1b[38;5;211m', bold: '\x1b[1m', selected: '\x1b[48;5;236m',
};
const ansi = /\x1b\[[\d;]*m/g;
const clean = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '');
const color = (style, value) => `${style}${value}${reset}`;
const cells = char => {
  if (/\p{Mark}/u.test(char)) return 0;
  return /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1f000}-\u{1faff}\u{20000}-\u{3ffff}]/u.test(char) ? 2 : 1;
};
const length = value => [...value.replace(ansi, '')].reduce((sum, char) => sum + cells(char), 0);
const spaces = count => ' '.repeat(Math.max(0, count));
const pad = (value, width) => value + spaces(width - length(value));
const right = (value, width) => spaces(width - length(value)) + value;

function fit(value, width) {
  const label = clean(value);
  if (length(label) <= width) return label;
  let result = '';
  let used = 0;
  for (const char of label) {
    if (used + cells(char) >= width) break;
    result += char;
    used += cells(char);
  }
  return width > 0 ? `${result}…` : '';
}

const pct = value => value == null ? '—' : `${Math.round(value)}%`;
const gib = bytes => bytes == null ? '—' : `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
const ratio = (used, total) => used == null || !(total > 0) ? null : used / total * 100;
const metric = (value, unit) => value == null ? '—' : `${Math.round(value)}${unit}`;

function split(left, end, width) {
  return pad(left, width - length(end)) + end;
}

function box(title, width, lines, accent = ink.cyan) {
  const label = ` ${title} `;
  const top = color(ink.line, '╭─') + color(accent + ink.bold, label)
    + color(ink.line, `${'─'.repeat(Math.max(0, width - length(label) - 3))}╮`);
  const rows = lines.map(line => color(ink.line, '│') + ' ' + pad(line, width - 4) + ' ' + color(ink.line, '│'));
  return [top, ...rows, color(ink.line, `╰${'─'.repeat(width - 2)}╯`)];
}

function pair(left, end) {
  return left.map((line, index) => `${line}  ${end[index]}`);
}

function gauge(label, value, detail, width, accent) {
  const valueLabel = color(accent + ink.bold, fit(detail, width - 9));
  const caption = split(color(ink.muted, label), valueLabel, width);
  const filled = Math.round(width * Math.min(100, Math.max(0, value ?? 0)) / 100);
  const bar = color(accent, '━'.repeat(filled)) + color(ink.line, '┄'.repeat(width - filled));
  return [caption, bar];
}

function details(parts, width) {
  return color(ink.muted, fit(parts.join('  ·  '), width));
}

function chart(history, width) {
  const height = 4;
  const columns = width - 5;
  const offset = columns - history.length;
  const ticks = ['100%', '', ' 50%', '  0%'];
  const blocks = ' ▁▂▃▄▅▆▇█';
  return Array.from({ length: height }, (_, row) => {
    const baseline = row === height - 1 ? '─' : '·';
    let values = '';
    for (const value of history) {
      const units = Math.round(Math.min(100, Math.max(0, value ?? 0)) * height * 8 / 100);
      const fill = Math.min(8, Math.max(0, units - (height - 1 - row) * 8));
      values += fill ? color(row < 2 ? ink.cyan : ink.blue, blocks[fill]) : color(ink.line, baseline);
    }
    return color(ink.line, baseline.repeat(offset)) + values + color(ink.muted, right(ticks[row], 5));
  });
}

function gpuPanel(state, width, wide) {
  const gpu = state.gpus[state.gpuIndex];
  const inside = width - 4;
  const name = gpu?.name ?? state.gpuStatus;
  const device = gpu && width >= 48 ? `GPU ${state.gpuIndex + 1}/${state.gpus.length}` : '';
  const identity = split(color(ink.bright + ink.bold, fit(name, inside - length(device) - 1)),
    color(ink.muted, device), inside);
  const vram = gpu?.used == null || gpu.total == null ? '—' : `${gib(gpu.used * 1024 ** 2)} / ${gib(gpu.total * 1024 ** 2)}`;
  const compact = wide && width < 56;
  const power = gpu?.power != null && gpu.powerLimit != null
    ? `${metric(gpu.power, '')}${compact ? '/' : ' / '}${metric(gpu.powerLimit, ' W')}`
    : metric(gpu?.power, ' W');
  const readings = [
    `TEMP ${metric(gpu?.temperature, '°C')}`,
    `POWER ${power}`,
    `FAN ${pct(gpu?.fan)}`,
    `${compact ? 'CLK' : 'CLOCK'} ${metric(gpu?.clock, ' MHz')}`,
    `${compact ? 'MEM' : 'MEM CTRL'} ${pct(gpu?.memoryLoad)}`,
    `${compact ? 'DRV' : 'DRIVER'} ${gpu?.driver ?? '—'}`,
  ];
  const lines = [identity,
    ...gauge('GPU LOAD', gpu?.load, pct(gpu?.load), inside, ink.cyan),
    ...gauge('VRAM', ratio(gpu?.used, gpu?.total), vram, inside, ink.violet),
    details(readings.slice(0, wide ? 3 : 2), inside),
    details(wide ? readings.slice(3) : readings.slice(2, 4), inside),
  ];
  if (!wide) lines.push(details(readings.slice(4), inside));
  return box('GRAPHICS', width, lines);
}

function historyPanel(state, width) {
  const inside = width - 4;
  const history = (state.history.get(state.gpus[state.gpuIndex]?.id) ?? []).slice(-(inside - 5));
  const last = history.at(-1);
  const peak = history.reduce((highest, value) => value == null ? highest : Math.max(highest ?? 0, value), null);
  return box('GPU HISTORY', width, [
    split(color(ink.muted, 'GPU UTILIZATION'), color(ink.cyan + ink.bold, pct(last)), inside),
    ...chart(history, inside),
    '',
    split(color(ink.muted, `${history.length} samples`), color(ink.violet, `Peak ${pct(peak)}`), inside),
  ], ink.violet);
}

function systemPanel(state, width) {
  const leftWidth = Math.floor((width - 2) / 2);
  const rightWidth = width - leftWidth - 2;
  const { cpu, cores, used, memory } = state.system;
  const ram = ratio(used, memory);
  return pair(
    box('PROCESSOR', leftWidth, gauge(`${cores} LOGICAL`, cpu, pct(cpu), leftWidth - 4, ink.green), ink.green),
    box('SYSTEM RAM', rightWidth, gauge(`RAM ${pct(ram)}`, ram,
      rightWidth >= 34 ? `${gib(used)} / ${gib(memory)}` : gib(used), rightWidth - 4, ink.pink), ink.pink),
  );
}

export function filterProcesses(state) {
  const search = state.filter.trim().toLowerCase();
  const source = state.gpuView ? state.gpuProcesses : state.processes;
  const rows = source.filter(row => row.name.toLowerCase().includes(search) || String(row.pid).includes(search));
  const column = state.sort;
  rows.sort((a, b) => {
    if (a[column] == null || b[column] == null) {
      return Number(a[column] == null) - Number(b[column] == null) || a.pid - b.pid;
    }
    const order = column === 'name' ? a.name.localeCompare(b.name) : a[column] - b[column];
    const memoryOrder = column === 'gpu' ? (b.vram ?? 0) - (a.vram ?? 0) : 0;
    return order * state.direction || memoryOrder || a.pid - b.pid;
  });
  return rows;
}

function processPanel(state, rows, width, capacity) {
  const inside = width - 4;
  const { gpuView } = state;
  const compact = width < 70;
  const bytes = value => {
    if (value == null) return '—';
    return value >= 1024 ** 3 ? gib(value) : `${(value / 1024 ** 2).toFixed(compact ? 0 : 1)} MiB`;
  };
  const columns = [{ key: 'pid', label: 'PID', size: 8, format: String, style: ink.muted }];
  if (gpuView) {
    columns.push(
      { key: 'gpu', label: 'GPU', size: 7, format: pct, style: ink.cyan },
      { key: 'engine', label: 'ENGINE', size: compact ? 9 : 15, format: value => value || '—', style: ink.text },
      { key: 'vram', label: 'VRAM', size: compact ? 9 : 11, format: bytes, style: ink.violet },
    );
    if (state.windows && width >= 62) columns.push({ key: 'shared', label: 'SHARED', size: 11, format: bytes, style: ink.pink });
  } else {
    columns.push(
      { key: 'cpu', label: 'CPU', size: 9, format: value => value == null ? '—' : `${value.toFixed(1)}%`, style: ink.green },
      { key: 'rss', label: 'RAM', size: 11, format: bytes, style: ink.pink },
    );
  }
  const nameWidth = inside - columns.reduce((total, column) => total + column.size, 0);
  columns.unshift({ key: 'name', label: 'NAME', size: nameWidth, format: String, style: ink.text });

  const total = gpuView ? state.gpuProcesses.length : state.processes.length;
  const count = state.filter ? `${rows.length}/${total}` : String(rows.length);
  const range = rows.length ? `${state.offset + 1}–${Math.min(rows.length, state.offset + capacity)} of ${count}` : count;
  const filter = state.filtering ? `/${state.filter}▏` : state.filter ? `/${state.filter}` : '';
  const gpuScope = state.windows ? 'ALL WINDOWS GPU ADAPTERS' : 'NVIDIA GPU ADAPTERS';
  const lines = [
    split(color(filter ? ink.violet : ink.muted, fit(filter || (gpuView ? gpuScope : 'CPU SHARE  ·  RAM WORKING SET'), inside - length(range) - 1)),
      color(ink.muted, range), inside),
    columns.map(({ key, label, size }) => {
      const active = state.sort === key;
      const heading = label + (active ? state.direction < 0 ? ' ↓' : ' ↑' : '');
      return color(active ? ink.cyan + ink.bold : ink.muted, (key === 'name' ? pad : right)(heading, size));
    }).join(''),
  ];
  const shown = rows.slice(state.offset, state.offset + capacity);
  for (const [index, row] of shown.entries()) {
    const bg = index % 2 === 0 ? ink.selected : '';
    lines.push(columns.map(({ key, size, format, style }) => {
      const value = fit(format(row[key]), size - 1);
      const display = (key === 'name' ? pad : right)(value, size);
      return color(bg + (value === '—' ? ink.muted : style), display);
    }).join(''));
  }
  const status = gpuView ? state.gpuProcessStatus : state.processStatus;
  const empty = !state.filter && gpuView ? 'No active GPU processes' : 'No matching processes';
  if (!shown.length) lines.push(color(ink.muted, fit(status || empty, inside)));
  while (lines.length < capacity + 2) lines.push('');
  return box(gpuView ? 'GPU PROCESSES' : 'PROCESSES', width, lines, ink.blue);
}

function uptime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return `${days ? `${days}d ` : ''}${hours}h ${minutes % 60}m`;
}

const splashLetters = {
  G: ['01111', '10000', '10111', '10001', '01111'],
  P: ['11110', '10001', '11110', '10000', '10000'],
  U: ['10001', '10001', '10001', '10001', '01110'],
  L: ['10000', '10000', '10000', '10000', '11111'],
  S: ['01111', '10000', '01110', '00001', '11110'],
  E: ['11111', '10000', '11110', '10000', '11111'],
  ' ': ['00', '00', '00', '00', '00'],
};

export function renderSplash(columns, rows, progress) {
  const width = Math.min(64, columns - 2);
  if (width < 19 || rows < 8) {
    return rows > 0 ? [color(ink.cyan + ink.bold, fit('◆ GPU PULSE', columns - 1))] : [];
  }

  const inner = width - 4;
  const center = (value, size) => {
    const left = Math.floor((size - length(value)) / 2);
    return pad(spaces(left) + value, size);
  };
  const phase = Math.max(0, Math.min(1, progress));
  const sweep = Math.floor(phase * (inner + 12)) - 6;
  const ramp = [ink.violet, ink.blue, ink.cyan, ink.bright];
  const trace = Array.from({ length: inner }, (_, index) => {
    const distance = Math.abs(index - sweep);
    const style = ramp[Math.max(0, 3 - Math.floor(distance / 2))];
    return color(distance > 8 ? ink.line : style, distance < 2 ? '━' : '─');
  }).join('');
  const large = width >= 57 && rows >= 14;
  const wordmark = large ? Array.from({ length: 5 }, (_, row) => {
    const pixels = [...'GPU PULSE'].map(letter => splashLetters[letter][row]).join('0');
    const start = Math.floor((inner - pixels.length) / 2);
    return [...pixels].map((pixel, column) => {
      if (pixel !== '1') return ' ';
      const distance = Math.abs(start + column - sweep);
      const style = distance <= 1 ? ink.bright : distance <= 4 ? ink.cyan : column < 18 ? ink.blue : ink.violet;
      return color(style, '█');
    }).join('');
  }) : [color(ink.cyan + ink.bold, '◆ GPU PULSE')];

  const meterWidth = Math.min(24, inner - 5);
  const filled = Math.floor(meterWidth * phase);
  const meter = color(ink.cyan, '━'.repeat(filled)) + color(ink.line, '┄'.repeat(meterWidth - filled));
  const content = ['', ...wordmark.map(line => center(line, inner)),
    center(color(ink.muted, fit('LIVE HARDWARE MONITOR', inner)), inner), center(meter, inner), ''];
  const panel = [color(ink.line, '╭─') + trace + color(ink.line, '─╮'),
    ...content.map(line => color(ink.line, '│') + ' ' + pad(line, inner) + ' ' + color(ink.line, '│')),
    color(ink.line, `╰${'─'.repeat(width - 2)}╯`)];
  const top = Math.floor((rows - panel.length) / 2);
  const left = spaces(Math.floor((columns - width) / 2));
  return [...Array.from({ length: top }, () => ''), ...panel.map(line => left + line)];
}

export function render(state, columns, rows) {
  if (columns < 48 || rows < 24) {
    const width = Math.max(0, columns - 1);
    return { lines: [color(ink.cyan + ink.bold, fit('GPU PULSE', width)),
      fit('Resize to at least 48 × 24. Q quits.', width)].slice(0, rows), capacity: 1 };
  }
  const width = Math.min(columns - 1, 152);
  const wide = width >= 79;
  const status = state.paused ? 'Ⅱ PAUSED' : state.updated ? '● LIVE' : '◌ STARTING';
  const statusColor = state.paused ? ink.amber : ink.green;
  const heading = split(color(ink.cyan + ink.bold, '◆ GPU PULSE'),
    color(statusColor + ink.bold, status) + color(ink.muted, `  ${state.interval / 1000}s`), width);
  const updated = state.updated?.toLocaleTimeString() ?? 'Waiting for sample';
  const subtitle = split(color(ink.muted, fit(`${state.host}  ·  UP ${uptime(state.system.uptime)}`, width - length(updated) - 2)),
    color(ink.muted, updated), width);
  const gpuWidth = Math.ceil(width * 0.60);
  const panels = wide
    ? pair(gpuPanel(state, gpuWidth, true), historyPanel(state, width - gpuWidth - 2))
    : gpuPanel(state, width, false);
  const system = systemPanel(state, width);
  const capacity = Math.max(1, rows - panels.length - system.length - 8);
  const processes = filterProcesses(state);
  state.offset = Math.max(0, Math.min(state.offset, processes.length - capacity));
  const footer = state.filtering ? 'Type to filter by name or PID  ·  Enter apply  ·  Esc cancel'
    : width >= 110 ? 'Tab GPU  ·  G view  ·  Space pause  ·  S sort  ·  R reverse  ·  / filter  ·  ↑↓ scroll  ·  [] rate  ·  Q quit'
      : width >= 76 ? 'G view  Tab GPU  Space pause  S sort  / filter  ↑↓ scroll  [] rate  Q quit'
        : 'G view  Space pause  S sort  / filter  Q quit';
  return {
    lines: [heading, subtitle, '', ...panels, ...system,
      ...processPanel(state, processes, width, capacity), color(ink.muted, fit(footer, width))],
    capacity,
  };
}
