import { chromium, devices, webkit } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const output = 'docs/screenshots';
await mkdir(output, { recursive: true });
const mobile = await webkit.launch();
try {
  for (const colorScheme of ['light', 'dark']) {
    const context = await mobile.newContext({
      ...devices['iPhone 13'],
      viewport: { width: 390, height: 844 },
      colorScheme,
    });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:5173/');
    await page.getByRole('heading', { name: '本月概览', level: 1 }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${output}/home-iphone-${colorScheme}.png`, scale: 'css' });
    await context.close();
  }
} finally {
  await mobile.close();
}
const desktop = await chromium.launch({ channel: 'msedge' });
try {
  const page = await desktop.newPage({
    viewport: { width: 1440, height: 1100 },
    colorScheme: 'light',
  });
  await page.goto('http://127.0.0.1:5173/');
  await page.getByRole('heading', { name: '本月概览', level: 1 }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${output}/home-desktop-light.png`, fullPage: true });
} finally {
  await desktop.close();
}
console.log(`Screenshots saved to ${output}`);
