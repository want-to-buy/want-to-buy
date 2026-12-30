import { defineConfig, devices } from '@playwright/test';

if (process.env.NODE_ENV === 'production') {
  throw new Error('Playwright is disabled in production.');
}
const testEnv = { NODE_ENV: 'test', WTB_E2E: '1' };

export default defineConfig({
  testDir: './e2e',
  outputDir: '.playwright/results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['html'], ['github']] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node server/e2e-api.mjs',
      env: testEnv,
      url: 'http://127.0.0.2:3002/api/health',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'npm run preview',
      env: testEnv,
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
