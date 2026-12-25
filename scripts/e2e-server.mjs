#!/usr/bin/env node
/**
 * Servidor aislado para tests E2E.
 *
 * - Usa un IRIS_DATA_DIR temporal (no toca la DB ni los medios del repo).
 * - Desactiva la precarga del modelo (IRIS_PRELOAD_MODEL=0) para que los tests
 *   de UI no compilen OpenVINO.
 * - Desactiva el watchdog de stdin para no depender de un pipe interactivo.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.IRIS_E2E_PORT || '8765';
const dataDir =
  process.env.IRIS_E2E_DATA_DIR ||
  path.join(os.tmpdir(), 'iris-e2e-data');

function findPython() {
  if (process.env.IRIS_E2E_PYTHON) return process.env.IRIS_E2E_PYTHON;
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(rootDir, '.venv', 'Scripts', 'python.exe'),
          path.join(rootDir, 'venv', 'Scripts', 'python.exe'),
        ]
      : [
          path.join(rootDir, '.venv', 'bin', 'python'),
          path.join(rootDir, 'venv', 'bin', 'python'),
          'python3',
          'python',
        ];
  for (const candidate of candidates) {
    if (candidate.includes(path.sep) || candidate.includes('/')) {
      if (fs.existsSync(candidate)) return candidate;
    } else {
      return candidate;
    }
  }
  return 'python';
}

if (!process.env.IRIS_E2E_KEEP_DATA) {
  fs.rmSync(dataDir, { recursive: true, force: true });
}
fs.mkdirSync(dataDir, { recursive: true });

const python = findPython();
const env = {
  ...process.env,
  IRIS_HOST: '127.0.0.1',
  IRIS_PORT: port,
  IRIS_DATA_DIR: dataDir,
  IRIS_PRELOAD_MODEL: '0',
  IRIS_STDIN_WATCHDOG: '0',
  PYTHONUNBUFFERED: '1',
};

const resultsDir = path.join(rootDir, 'test-results');
fs.mkdirSync(resultsDir, { recursive: true });
const logPath = path.join(resultsDir, 'e2e-server.log');
const logFd = fs.openSync(logPath, 'w');
fs.writeSync(
  logFd,
  `[e2e-server] Iniciando ${path.basename(python)} iris_worker.py en http://127.0.0.1:${port} (data: ${dataDir})\n`
);

const child = spawn(python, ['iris_worker.py'], {
  cwd: rootDir,
  env,
  stdio: ['ignore', logFd, logFd],
});

function stopChild() {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    const killer = spawn(
      'taskkill',
      ['/pid', String(child.pid), '/T', '/F'],
      { stdio: 'ignore' }
    );
    killer.on('error', () => child.kill());
  } else {
    child.kill('SIGTERM');
  }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    stopChild();
    process.exit(0);
  });
}

process.on('exit', stopChild);

child.on('error', (error) => {
  console.error(`[e2e-server] Error lanzando el servidor: ${error.message}`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`[e2e-server] Servidor terminado por señal ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 0);
});
