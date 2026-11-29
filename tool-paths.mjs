import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

function isAbsolute(file) {
  if (!file || !path.isAbsolute(file)) return false;
  return process.platform !== 'win32' || path.parse(file).root.length > 1;
}

export function resolveExecutable(candidates, override) {
  for (const file of override === undefined ? candidates : [override]) {
    if (!isAbsolute(file)) continue;
    try {
      if (!statSync(file).isFile()) continue;
      accessSync(file, constants.X_OK);
      return file;
    } catch {
      // Missing or inaccessible, try the next installation location.
    }
  }
  throw Object.assign(new Error('No executable found in the configured installation locations'), { code: 'ENOENT' });
}

const { SystemRoot, ProgramFiles, ProgramW6432 } = process.env;
const systemRoot = isAbsolute(SystemRoot) ? SystemRoot : 'C:\\Windows';
const programDirs = [...new Set([ProgramW6432, ProgramFiles].filter(isAbsolute))];

export function nvidiaSmiPath() {
  const candidates = process.platform === 'win32' ? [
    path.join(systemRoot, 'System32', 'nvidia-smi.exe'),
    ...programDirs.map(dir => path.join(dir, 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')),
  ] : [
    '/usr/bin/nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi', '/usr/local/nvidia/bin/nvidia-smi',
    '/usr/local/bin/nvidia-smi', '/bin/nvidia-smi', '/run/current-system/sw/bin/nvidia-smi',
  ];
  return resolveExecutable(candidates, process.env.GPU_PULSE_NVIDIA_SMI);
}

export function getconfPath() {
  return resolveExecutable(['/usr/bin/getconf', '/bin/getconf', '/run/current-system/sw/bin/getconf'],
    process.env.GPU_PULSE_GETCONF);
}

export function windowsPowerShellPath() {
  return resolveExecutable([path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')]);
}
