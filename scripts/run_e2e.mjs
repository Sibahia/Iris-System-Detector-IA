#!/usr/bin/env node
/**
 * Ejecutor de Playwright con watchdog.
 *
 * Objetivos:
 * - Ejecutar por defecto en modo visible (ventana del navegador abierta).
 * - Matar la ejecución completa si se queda bloqueada más allá del watchdog.
 * - Registrar marcas de tiempo para saber en qué fase está.
 *
 * Uso:
 *   node scripts/run_e2e.mjs               # headed por defecto
 *   node scripts/run_e2e.mjs --headless    # sin ventana (CI)
 *   node scripts/run_e2e.mjs e2e/flows.spec.js
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);

let headless = process.env.PW_HEADLESS === '1';
const filteredArgs = [];
for (const arg of args) {
  if (arg === '--headless') {
    headless = true;
  } else if (arg === '--headed') {
    headless = false;
  } else {
    filteredArgs.push(arg);
  }
}

const env = {
  ...process.env,
  PW_HEADLESS: headless ? '1' : '0',
};

const watchdogMs = Number(
  process.env.PW_WATCHDOG_MS || (headless ? 15 : 16) * 60 * 1000
);

function stamp(message) {
  const now = new Date().toISOString().slice(11, 19);
  console.log(`[e2e ${now}] ${message}`);
}

let cliPath;
try {
  cliPath = require.resolve('@playwright/test/cli');
} catch (error) {
  console.error(
    'No se encontró @playwright/test. Ejecuta primero: npm install'
  );
  process.exit(1);
}

stamp(
  `Iniciando Playwright (${headless ? 'headless' : 'ventana visible'}, watchdog ${Math.round(watchdogMs / 1000)}s)`
);

const child = spawn(process.execPath, [cliPath, 'test', ...filteredArgs], {
  stdio: 'inherit',
  env,
});

let finished = false;
let timedOut = false;

function killTree(signal = 'SIGTERM') {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
    });
  } else {
    try {
      child.kill(signal);
    } catch {
      /* proceso ya terminado */
    }
  }
}

const heartbeat = setInterval(() => {
  stamp('Ejecución en curso...');
}, 30_000);
heartbeat.unref?.();

const watchdog = setTimeout(() => {
  timedOut = true;
  console.error(
    `[e2e] Watchdog agotado tras ${Math.round(watchdogMs / 1000)}s. Matando la ejecución.`
  );
  killTree('SIGKILL');
}, watchdogMs);
watchdog.unref?.();

function cleanup() {
  clearInterval(heartbeat);
  clearTimeout(watchdog);
}

process.on('SIGINT', () => {
  cleanup();
  killTree('SIGTERM');
  process.exit(130);
});

process.on('SIGTERM', () => {
  cleanup();
  killTree('SIGTERM');
  process.exit(143);
});

child.on('error', (error) => {
  cleanup();
  console.error(`[e2e] No se pudo lanzar Playwright: ${error.message}`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (finished) return;
  finished = true;
  cleanup();
  if (timedOut) {
    process.exit(124);
  }
  if (signal) {
    stamp(`Playwright terminó por señal ${signal}`);
    process.exit(1);
  }
  stamp(`Playwright terminó con código ${code}`);
  process.exit(code ?? 0);
});
