import { defineConfig, devices } from '@playwright/test';

/**
 * Runs against the real API. The database must already be migrated and seeded,
 * and the backend variables (DATABASE_URL, JWT secrets, SEED_ADMIN_*) exported.
 */
export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  use: { baseURL: 'http://localhost:4173', trace: 'on-first-retry' },
  webServer: [
    {
      command: 'npx tsx src/server.ts',
      cwd: '../backend',
      url: 'http://localhost:5000/api/v1/health',
      env: { PORT: '5000', FRONTEND_URL: 'http://localhost:4173' },
      reuseExistingServer: false,
    },
    {
      command: 'npm run build && npm run preview -- --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
    },
  ],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
