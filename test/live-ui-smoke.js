const { chromium } = require('playwright-core');
const fs = require('node:fs');
const paths = [process.env.BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean);
const executablePath = paths.find(p => fs.existsSync(p));
if (!executablePath) throw new Error('Set BROWSER_PATH to an installed Chromium executable.');
const base = process.env.TEST_URL || 'http://127.0.0.1:4173';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(base)) throw new Error('Use a local test server.');
(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const store = await browser.newPage(), supplier = await browser.newPage(), stamp = Date.now();
    async function register(page, role) {
      await page.goto(base);
      await page.locator('[data-action="auth"]').first().click();
      await page.locator('[data-action="auth-tab"][data-type="register"]').click();
      const form = page.locator('form[data-form="auth"]');
      await form.locator('[name=role]').selectOption(role);
      await form.locator('[name=name]').fill('테스트 담당자');
      await form.locator('[name=orgName]').fill(role === 'owner' ? '테스트 매장' : '테스트 업체');
      await form.locator('[name=email]').fill(role + stamp + '@example.invalid');
      await form.locator('[name=password]').fill('test-password-12345');
      await form.locator('[type=submit]').click();
      await page.getByRole('heading', { name: role === 'owner' ? '매장 입고 일정' : '납품 일정' }).waitFor();
    }
    await register(store, 'owner'); await register(supplier, 'supplier');
    await store.locator('[data-action="nav"][data-page="connections"]').click();
    await store.locator('[data-action="invite-supplier"]').click();
    const code = await store.locator('#invite-code').innerText();
    await supplier.locator('[data-action="nav"][data-page="connections"]').click();
    await supplier.locator('[data-action="connect"]').first().click();
    await supplier.locator('input[name=code]').fill(code);
    await supplier.locator('form[data-form="connect"] [type=submit]').click();
    await supplier.getByText('연결됨', { exact: true }).waitFor();
    await supplier.locator('[data-action="nav"][data-page="schedule"]').click();
    await supplier.locator('[data-action="add"]').first().click();
    await supplier.locator('input[name=item]').fill('테스트 원두');
    await supplier.locator('form[data-form="add"] [type=submit]').click();
    await supplier.getByText('테스트 원두', { exact: true }).first().waitFor();
    await store.reload();
    await store.getByText('테스트 원두', { exact: true }).first().click();
    await store.getByRole('button', { name: '제안 수락' }).click();
    await store.locator('#dialog').waitFor({ state: 'hidden' });
    await store.getByText('테스트 원두', { exact: true }).first().click();
    await store.getByText('확정', { exact: true }).first().waitFor();
    await supplier.reload();
    await supplier.getByText('테스트 원두', { exact: true }).first().click();
    await supplier.getByText('확정', { exact: true }).first().waitFor();
    console.log('Live UI smoke passed: registration, invite, connection, request, acceptance, shared state.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
