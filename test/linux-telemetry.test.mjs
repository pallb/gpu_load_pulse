import assert from 'node:assert/strict';
import test from 'node:test';
import { createLinuxProcessReader, parseLinuxProcess, parseNvidiaPmon } from '../linux-telemetry.mjs';

test('Linux process stats preserve names containing parentheses and track process identity', () => {
  const fields = Array(22).fill('0');
  fields[0] = 'R';
  fields[11] = '300';
  fields[12] = '25';
  fields[19] = '18290';
  fields[21] = '256';
  assert.deepEqual(parseLinuxProcess(50, `50 (worker ) thread) ${fields.join(' ')}`, 100, 4096), {
    pid: 50, name: 'worker ) thread', cpuTime: 3.25, rss: 1048576, started: '18290',
  });
  assert.equal(parseLinuxProcess(50, '50 (incomplete) R', 100, 4096), null);
});

test('NVIDIA process output follows the driver header and preserves missing metrics', () => {
  const data = `
# gpu pid type sm mem enc dec jpg ofa fb ccpm command
# Idx # C/G % % % % % % MB MB name
0 123 C 18 50 2 0 - - 384 - worker
1 123 C 17 65 3 45 - - 128 - worker
0 456 G - - - - - - - - browser renderer
2 - - - - - - - - - - -`;
  assert.deepEqual(parseNvidiaPmon(data, [{ pid: 123, name: 'compute worker' }]), [
    { pid: 123, name: 'compute worker', gpu: 45, engine: 'Decode', vram: 512 * 1024 ** 2 },
    { pid: 456, name: 'browser renderer', gpu: null, engine: '', vram: null },
  ]);
  assert.deepEqual(parseNvidiaPmon('# gpu pid type sm mem enc dec fb command\n0 8 G 30 99 0 0 156 terminal', []), [
    { pid: 8, name: 'terminal', gpu: 30, engine: 'SM', vram: 156 * 1024 ** 2 },
  ]);
  assert.equal(parseNvidiaPmon('Not supported', []), null);
});

test('Linux process reader returns live CPU and RAM counters', { skip: process.platform !== 'linux' }, async () => {
  const reader = createLinuxProcessReader();
  try {
    const { processes } = await reader.read();
    const self = processes.find(row => row.pid === process.pid);
    assert.ok(self?.rss > 0);
    assert.ok(self.cpuTime >= 0);
  } finally {
    reader.close();
  }
});
