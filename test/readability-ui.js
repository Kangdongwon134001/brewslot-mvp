'use strict';
const { chromium } = require('playwright-core');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const base = process.env.TEST_URL || 'http://127.0.0.1:4173';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(base)) throw new Error('Use a local test server.');
const executablePath = [process.env.BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean).find(p => fs.existsSync(p));
if (!executablePath) throw new Error('Set BROWSER_PATH to a Chromium executable.');

(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const width of [320, 390, 768, 900, 1024, 1280, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.goto(base); await page.locator('.gantt-open').first().waitFor();
      const sizes = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth,
        nav: [...document.querySelectorAll('.nav-button')].every(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }) }));
      assert.equal(sizes.width, sizes.viewport, `${width}px horizontal overflow`);
      assert.ok(sizes.nav, `${width}px navigation clipped`);
      await page.locator('.gantt-open').first().click(); await page.locator('#inspector:not([hidden])').waitFor();
      await page.keyboard.press('Escape'); await page.locator('#inspector').waitFor({ state: 'hidden' });
      await page.locator('[data-action="view-mode"][data-mode="week"]').click();
      assert.equal(await page.locator('.calendar-day').count(), 7);
      await page.locator('[data-action="view-mode"][data-mode="month"]').click();
      assert.equal(await page.locator('.calendar-day').count(), 42);
      await page.locator('[data-action="view-mode"][data-mode="list"]').click();
      assert.ok(await page.locator('.board-table tbody tr').count() > 0);
      assert.deepEqual(errors, []);
      await page.close(); console.log(`${width}px passed`);
    }
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(base); await page.locator('.gantt-open').first().waitFor();
    await page.locator('.issue-filter[data-filter="risk"]').click();
    await page.locator('[data-action="clear-filter"]').click();
    await page.locator('[data-action="view-mode"][data-mode="week"]').click();
    const draggable = page.locator('.calendar-item[draggable="true"]').first();
    await draggable.dragTo(page.locator('.calendar-day').nth(2));
    await page.locator('form[data-form="propose"] [name=date]').waitFor();
    assert.equal(await page.locator('form[data-form="propose"] [name=date]').inputValue(), await page.locator('.calendar-day').nth(2).getAttribute('data-drop-date'));
    await page.locator('#dialog [data-action="close"]').click();
    await page.locator('[data-action="view-mode"][data-mode="list"]').click();
    await page.locator('[data-action="scope"][data-scope="day"]').click();
    const checks = page.locator('[data-select-id]:not(:disabled)');
    await checks.first().check(); await checks.nth(1).check();
    await page.locator('[data-action="bulk"]').click(); await page.locator('form[data-form="bulk"]').waitFor();
    await page.locator('#dialog [data-action="close"]').click();
    await page.locator('[data-action="clear-selection"]').click();
    await page.locator('[data-action="view-mode"][data-mode="time"]').click();
    const bar = page.locator('.gantt-open').filter({ hasText: '원두 정기 납품' });
    await bar.scrollIntoViewIfNeeded(); const b = await bar.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2, { steps: 8 }); await page.mouse.up();
    await page.locator('form[data-form="propose"]').waitFor();
    assert.ok(await page.locator('form[data-form="propose"] [name=reason]').count());
    await page.locator('#dialog [data-action="close"]').click();
    await page.locator('[data-action="view-mode"][data-mode="list"]').click();
    const selected = page.locator('[data-select-id]:not(:disabled)');
    await selected.first().check(); await selected.nth(1).check();
    await page.locator('[data-action="bulk"]').click();
    await page.locator('form[data-form="bulk"] [name=reason]').fill('일괄 일정 조정');
    await page.locator('form[data-form="bulk"] [type=submit]').click();
    await page.locator('#dialog').waitFor({ state: 'hidden' });
    const logged = await page.evaluate(() => JSON.parse(localStorage.getItem('brewslot-demo-v1')).state.audit.filter(a => a.action === '일괄 변경 제안').length);
    assert.equal(logged, 2);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    } });
    await page.context().setOffline(true); await page.reload(); await page.locator('.gantt-open').first().waitFor();
    await page.context().setOffline(false);
    const supplierPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await supplierPage.goto(base); await supplierPage.locator('[data-action="demo-role"][data-role="supplier"]').click();
    await supplierPage.locator('#store-picker').selectOption('*');
    await supplierPage.locator('#group-by').selectOption('buyer');
    assert.ok(await supplierPage.locator('.gantt-group').count() >= 2, 'supplier groups connected stores');
    await supplierPage.close();
    const holidayPage = await browser.newPage();
    await holidayPage.goto(base); await holidayPage.locator('[data-action="add"]').first().click();
    const form = holidayPage.locator('form[data-form="add"]');
    await form.locator('[name="supplierName"]').fill('테스트 공급사');
    await form.locator('[name="item"]').fill('테스트 품목');
    await form.locator('[name="date"]').fill('2026-12-25');
    await form.locator('[type="submit"]').click();
    await holidayPage.locator('#calendar-warning[open]').waitFor();
    assert.match(await holidayPage.locator('#calendar-warning-list').innerText(), /기독탄신일/);
    await holidayPage.locator('#calendar-warning [value="cancel"]').click();
    assert.equal(await form.locator('[name="item"]').inputValue(), '테스트 품목');
    await holidayPage.close();
    console.log('Workspace filters, selection, views and drag passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
