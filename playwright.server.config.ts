import { defineConfig } from 'playwright/test';
import base from './playwright.config';

/** Tests that need the local Supabase. Run them with `npm run test:server`, which starts everything. */
export default defineConfig({
  ...base,
  testDir: './e2e/server',
  testIgnore: [],
  // Each test uses several browser windows that wait for each other.
  timeout: 60_000,
  use: { ...base.use, baseURL: 'http://localhost:5174' },
  projects: [{ name: 'server' }],
});
