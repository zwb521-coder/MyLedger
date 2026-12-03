import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  testMatch: '**/pwa.browser.ts',
  outputDir: 'test-results-pwa',
  fullyParallel: true,
  workers: 2,
  timeout: 60000,
  expect: { timeout: 12000 },
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4175', trace: 'retain-on-failure' },
  webServer: {
    command: 'node tests/pwa-server.mjs',
    url: 'http://127.0.0.1:4175/health',
    reuseExistingServer: false,
  },
  projects: [
    { name: 'pwa-edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
    { name: 'pwa-webkit', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
  ],
});
