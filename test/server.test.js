const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brewslot-test-'));
process.env.DATA_DIR = dir;
process.env.ALLOWED_ORIGINS = 'https://example.github.io';
const { server, db } = require('../server.js');
let base;
test.before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  db.close();
  if (path.dirname(dir) === os.tmpdir() && path.basename(dir).startsWith('brewslot-test-')) fs.rmSync(dir, { recursive: true, force: true });
});
async function call(method, route, token, data, origin) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (origin) headers.Origin = origin;
  const res = await fetch(base + route, { method, headers, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() };
}
test('live account, scoped scheduling, atomic import and integration key lifecycle', async () => {
  assert.equal((await call('GET', '/api/state')).status, 401);
  assert.equal((await call('POST', '/api/auth/register', null, { password: 'short' })).status, 400);
  const owner = await call('POST', '/api/auth/register', null, { email: 'owner@example.org', name: '관리자', role: 'owner', orgName: '카페', password: 'password-12345' });
  const supplier = await call('POST', '/api/auth/register', null, { email: 'supplier@example.org', name: '담당자', role: 'supplier', orgName: '로스터리', password: 'password-12345' });
  assert.equal(owner.status, 201); assert.equal(supplier.status, 201);
  const ot = owner.body.token, st = supplier.body.token;
  assert.equal((await call('GET', '/api/state', ot, undefined, 'https://evil.example')).status, 403);
  const cors = await call('GET', '/api/state', ot, undefined, 'https://example.github.io');
  assert.equal(cors.headers.get('access-control-allow-origin'), 'https://example.github.io');
  const inv = await call('POST', '/api/invites', ot, { kind: 'supplier' });
  assert.equal((await call('POST', '/api/connect', st, { code: inv.body.code })).status, 200);
  const state = (await call('GET', '/api/state', ot)).body;
  const b = { storeId: state.org.id, supplierId: supplier.body.user.orgId, categoryId: state.org.categories[1].id,
    item: '원두', date: '2026-12-23', start: 480, windowStart: 480, windowEnd: 600, duration: 20, amount: 100000, externalId: 'ERP-1' };
  const key = await call('POST', '/api/keys', st, {});
  assert.equal(key.status, 201);
  const first = await call('POST', '/api/integration/deliveries', key.body.token, b);
  const repeat = await call('POST', '/api/integration/deliveries', key.body.token, b);
  assert.equal(first.status, 200); assert.equal(repeat.body.id, first.body.id); assert.equal(repeat.body.existing, true);
  assert.equal((await call('POST', '/api/deliveries/' + first.body.id + '/respond', ot, { revision: 1, action: 'accept' })).status, 200);
  assert.equal((await call('POST', '/api/import', ot, { rows: [{ ...b, externalId: null }, { ...b, categoryId: 'bad' }] })).status, 400);
  assert.equal((await call('GET', '/api/state', ot)).body.deliveries.length, 1);
  assert.equal((await call('GET', '/api/state', key.body.token)).status, 401);
  assert.equal((await call('POST', '/api/keys/revoke', st, { suffix: key.body.token.slice(-6) })).status, 200);
  assert.equal((await call('GET', '/api/integration/deliveries', key.body.token)).status, 401);
  assert.equal((await call('POST', '/api/auth/login', null, { email: 'owner@example.org', password: 'password-12345' })).status, 200);
  assert.equal((await call('POST', '/api/auth/logout', ot, {})).status, 200);
  assert.equal((await call('GET', '/api/state', ot)).status, 401);
});
