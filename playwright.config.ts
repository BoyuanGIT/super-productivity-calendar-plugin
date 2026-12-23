import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  timeout: 35_000,
  expect: { timeout: 7000 },
  workers: 2,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:4387',
    headless: true,
    viewport: { width: 1440, height: 980 },
    timezoneId: 'Asia/Shanghai',
    launchOptions: process.env.CALENDAR_CHROMIUM
      ? { executablePath: process.env.CALENDAR_CHROMIUM }
      : {},
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
