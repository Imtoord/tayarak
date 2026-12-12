import { defineConfig, devices } from '@playwright/test';

// Browser journeys through the staff/merchant portal against a real API and a synthetic database (docs/qa/PORTAL_E2E.md).
// The locally installed Microsoft Edge is used by default so no browser download is needed; set
// E2E_BROWSER_CHANNEL=chromium after `npx playwright install chromium` to use Playwright's own build instead.
const channel = process.env.E2E_BROWSER_CHANNEL ?? 'msedge';
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  outputDir: './test-results',
  // Sign-in is rate limited per address (10 a minute) and every browser signs in through the same portal, so the
  // journeys run one after another and each one signs in once.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: { locale: 'ar-EG', timezoneId: 'Africa/Cairo', trace: 'retain-on-failure', screenshot: 'only-on-failure', actionTimeout: 15_000 },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1366, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel } },
  ],
});
