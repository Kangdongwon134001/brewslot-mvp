'use strict';
// Run against the local development server with TEST_URL set if needed.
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
      await page.goto(base);
      await page.locator('.event').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const result = await page.evaluate(() => {
        const events = [...document.querySelectorAll('.event')];
        const nav = [...document.querySelectorAll('.nav-button')];
        return {
          pageWidth: document.documentElement.scrollWidth,
          navVisible: nav.every(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }),
          events: events.map(el => ({
            position: getComputedStyle(el).position,
            font: parseFloat(getComputedStyle(el.querySelector('strong')).fontSize),
            clipped: [...el.querySelectorAll('strong,small')].some(s => s.scrollWidth > s.clientWidth + 1),
            rect: (() => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()
          }))
        };
      });
      assert.equal(result.pageWidth, width, `${width}px page overflow`);
      assert.ok(result.navVisible, `${width}px navigation clipped`);
      for (const event of result.events) {
        assert.ok(event.font >= 16, `${width}px event title too small`);
        assert.ok(!event.clipped, `${width}px event text clipped`);
      }
      if (width === 320 || width === 390) assert.ok(result.events.every(e => e.position === 'relative'), 'Mobile agenda expected');
      for (let i = 0; i < result.events.length; i++) for (let j = i + 1; j < result.events.length; j++) {
        const a = result.events[i].rect, b = result.events[j].rect;
        assert.ok(Math.min(a.right, b.right) - Math.max(a.left, b.left) < 1 ||
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < 1, `${width}px cards overlap`);
      }
      await page.locator('.event').first().click();
      await page.locator('#dialog[open]').waitFor();
      await page.locator('[data-action="close"]').click();
      if (width === 1440) {
        const movable = page.locator('.event:not(:has(use[href="#i-lock"]))').first();
        await movable.scrollIntoViewIfNeeded();
        const b = await movable.boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 36, { steps: 8 });
        await page.mouse.up();
        await page.getByRole('heading', { name: '입고 시간 제안' }).waitFor();
        await page.locator('[data-action="close"]').click();
      }
      await page.close();
      console.log(`${width}px passed`);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
