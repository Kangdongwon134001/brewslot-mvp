'use strict';
const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const candidates = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'
].filter(Boolean);
const executablePath = candidates.find(p => fs.existsSync(p));
if (!executablePath) throw new Error('Set BROWSER_PATH to an installed Chromium executable.');
(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const base = process.env.TEST_URL || 'http://127.0.0.1:4173';
  await page.goto(base); await page.locator('.gantt-open').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const out = process.env.SHOT_DIR;
  if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, 'store-desktop.png'), fullPage: true });
    await page.screenshot({ path: path.join(out, 'store-viewport.png') }); }
  await page.locator('[data-action="auto"]').first().click();
  await page.getByRole('heading', { name: '자동 배치안' }).waitFor();
  await page.locator('[data-action="apply-plan"]').click();
  await page.locator('[data-action="demo-role"][data-role="supplier"]').click();
  await page.locator('.gantt-open').filter({ hasText: '원두 정기 납품' }).click();
  await page.locator('#inspector').getByRole('button', { name: '승인', exact: true }).click();
  await page.locator('[data-action="close-inspector"]').click();
  await page.locator('[data-action="demo-role"][data-role="store"]').click();
  await page.locator('[data-action="view-mode"][data-mode="space"]').click();
  if (await page.locator('.floor-zone').count() < 3) throw new Error('Resource view missing');
  if (out) await page.screenshot({ path: path.join(out, 'space-viewport.png') });
  await page.locator('[data-action="layout-edit"]').click();
  await page.locator('[data-x="0"]').fill('42');
  await page.getByRole('button', { name: '배치도 저장' }).click();
  await page.locator('[data-action="layout-edit"]').waitFor();
  await page.locator('[data-action="nav"][data-page="settings"]').click();
  await page.getByRole('heading', { name: '매장 설정' }).first().waitFor();
  await page.locator('[data-action="nav"][data-page="list"]').click();
  const downloaded = page.waitForEvent('download');
  await page.locator('[data-action="template"]').click();
  const file = await downloaded;
  await page.locator('#import-file').setInputFiles({ name: 'template.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: fs.readFileSync(await file.path()) });
  await page.getByRole('heading', { name: '가져오기 확인' }).waitFor();
  await page.locator('[data-action="confirm-import"]').click();
  await page.locator('[data-action="add"]').first().click();
  await page.locator('form[data-form="add"]').waitFor();
  await page.locator('[data-action="close"]').click();
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const mp = await mobile.newPage(); mp.on('pageerror', e => errors.push(e.message));
  await mp.goto(base); await mp.locator('.gantt-open').first().waitFor(); await mp.evaluate(() => document.fonts.ready);
  if (out) await mp.screenshot({ path: path.join(out, 'store-mobile.png'), fullPage: true });
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  if (overflow) throw new Error('Mobile horizontal overflow');
  await browser.close();
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('UI smoke passed: schedule, proposal, supplier acceptance, resources, settings, Excel template, mobile.');
})().catch(e => { console.error(e); process.exitCode = 1; });
