import { defineConfig, devices } from 'playwright/test';

export default defineConfig({
  testDir: './e2e',
  testIgnore: '**/server/**',
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    viewport: { width: 1440, height: 900 },
    trace: 'on-first-retry',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: ['--force-device-scale-factor=1', '--high-dpi-support=1'],
    },
  },
  projects: [
    { name: 'desktop', testIgnore: ['**/mobile/**', '**/server/**'] },
    { name: 'mobile', testMatch: '**/mobile/**/*.spec.ts', use: { ...devices['Pixel 7'] } },
  ],
});
