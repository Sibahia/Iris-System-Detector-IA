// @ts-check
const { defineConfig } = require('@playwright/test');
const path = require('path');

const PORT = process.env.IRIS_E2E_PORT || '8765';
const HEADLESS = process.env.PW_HEADLESS === '1';
const SLOW_MO = Number(process.env.PW_SLOWMO ?? (HEADLESS ? 0 : 150));
const TEST_TIMEOUT = Number(process.env.PW_TEST_TIMEOUT || 60_000);
const GLOBAL_TIMEOUT = Number(process.env.PW_GLOBAL_TIMEOUT || 15 * 60_000);

module.exports = defineConfig({
  testDir: './e2e',
  outputDir: path.join(__dirname, 'test-results', 'artifacts'),
  timeout: TEST_TIMEOUT,
  globalTimeout: GLOBAL_TIMEOUT,
  expect: {
    timeout: Number(process.env.PW_EXPECT_TIMEOUT || 10_000),
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    headless: HEADLESS,
    viewport: { width: 1440, height: 900 },
    actionTimeout: Number(process.env.PW_ACTION_TIMEOUT || 15_000),
    navigationTimeout: Number(process.env.PW_NAVIGATION_TIMEOUT || 30_000),
    launchOptions: { slowMo: SLOW_MO },
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node scripts/e2e-server.mjs',
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: Number(process.env.PW_WEBSERVER_TIMEOUT || 120_000),
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
});
