import { chromium } from '@playwright/test';
const browser = await chromium.launch();
for (const [name, viewport, mobile] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 390, height: 844 }, true]]) {
  const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
  await page.goto('http://127.0.0.1:4397/#/topics/086ecc3e-2bff-440b-9f66-53544d363a64');
  await page.waitForSelector('.topic-channels', { timeout: 15000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'artifacts/projects/' + name + '-board.png' });
  if (!mobile) { await page.setViewportSize({ width: 1440, height: 900 }); const rail = page.locator('.rail'); await rail.screenshot({ path: 'artifacts/projects/rail.png' }); const pane = page.locator('.topic-board'); await pane.screenshot({ path: 'artifacts/projects/pane.png' }); }
  await page.close();
}
await browser.close();
