import { defineConfig, devices } from '@playwright/test';

// Tests in a real browser with a real kp2 and shells; see e2e/kp2.ts. `npm run test:e2e` builds both first.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Not tried again when one fails: a command that is sent twice only now and then is a bug as well.
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1400, height: 1000 },
    permissions: ['clipboard-read', 'clipboard-write'],
    trace: 'retain-on-failure',
  },
});
