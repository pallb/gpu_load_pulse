import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveExecutable } from '../tool-paths.mjs';

test('helper lookup ignores copies in the launch directory and on PATH', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gpu-pulse-path-'));
  const name = process.platform === 'win32' ? 'nvidia-smi.exe' : 'nvidia-smi';
  const lookalike = path.join(directory, name);
  try {
    writeFileSync(lookalike, '', { mode: 0o755 });
    const pathsModule = new URL('../tool-paths.mjs', import.meta.url).href;
    const result = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { resolveExecutable } from ${JSON.stringify(pathsModule)};
      assert.equal(resolveExecutable([${JSON.stringify(name)}, process.execPath]), process.execPath);
      assert.throws(() => resolveExecutable([process.execPath], ${JSON.stringify(name)}), { code: 'ENOENT' });
      console.log('ignored');
    `], { cwd: directory, env: { ...process.env, PATH: directory }, encoding: 'utf8' });
    assert.equal(result.trim(), 'ignored');
    assert.equal(resolveExecutable([], lookalike), lookalike);
    assert.throws(() => resolveExecutable([], directory), { code: 'ENOENT' });
  } finally {
    rmSync(lookalike, { force: true });
    rmdirSync(directory);
  }
});

test('Windows launcher requires a fully qualified Node override', { skip: process.platform !== 'win32' }, () => {
  const launcher = fileURLToPath(new URL('../Start-GpuPulse.cmd', import.meta.url));
  const cmd = path.join(process.env.SystemRoot, 'System32', 'cmd.exe');
  const args = ['/d', '/s', '/c', `""${launcher}" --help"`];
  const options = { encoding: 'utf8', windowsVerbatimArguments: true };
  const output = execFileSync(cmd, args, { ...options, env: { ...process.env, GPU_PULSE_NODE: process.execPath } });
  assert.match(output, /GPU Pulse/);
  assert.throws(() => execFileSync(cmd, args, {
    ...options, env: { ...process.env, GPU_PULSE_NODE: 'node.exe' }, stdio: ['ignore', 'pipe', 'pipe'],
  }), { status: 1, stderr: /GPU_PULSE_NODE must point to an absolute path/ });
});
