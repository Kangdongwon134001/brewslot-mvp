const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../public/domain.js');

function setup() {
  const state = D.empty();
  const owner = D.register(state, { email: 'owner@example.org', name: '관리자', role: 'owner', orgName: '카페' });
  const supplier = D.register(state, { email: 'supplier@example.org', name: '담당자', role: 'supplier', orgName: '로스터리' });
  const run = (u, p, b) => D.execute(state, u.id, 'POST', p, b);
  const inv = run(owner, '/api/invites', { kind: 'supplier' });
  run(supplier, '/api/connect', { code: inv.code });
  const org = state.orgs.find(o => o.id === owner.orgId);
  const body = { storeId: org.id, supplierId: supplier.orgId, item: '원두', categoryId: org.categories[1].id,
    date: '2026-12-23', windowStart: 480, windowEnd: 600, start: 480, duration: 20, amount: 100000 };
  return { state, owner, supplier, org, body, run };
}
test('half-open intervals and resource capacities', () => {
  const resources = [{ id: 'r', capacity: 2 }], req = { r: 1 };
  assert.equal(D.fits(480, 20, req, resources, [{ start: 500, duration: 20, req }]), true);
  assert.equal(D.fits(480, 20, req, resources, [{ start: 490, duration: 20, req }]), true);
  assert.equal(D.fits(480, 20, req, resources, [{ start: 490, duration: 20, req }, { start: 495, duration: 10, req }]), false);
  assert.equal(D.fits(480, 20, { r: 3 }, resources, []), false);
});
test('dates, windows and operating hours are validated', () => {
  const { org, body } = setup();
  assert.equal(D.dateOK('2026-02-30'), false);
  assert.throws(() => D.validateSlot({ ...body, start: 590 }, org));
  assert.throws(() => D.validateSlot({ ...body, start: 470 }, org));
  assert.doesNotThrow(() => D.validateSlot(body, org));
});
test('planning respects locks and produces feasible proposals', () => {
  const { state, org, body, run, owner } = setup();
  const a = run(owner, '/api/deliveries', body).id;
  run(owner, '/api/deliveries/' + a + '/lock', { revision: 1, locked: true });
  const b = run(owner, '/api/deliveries', { ...body, supplierId: null, supplierName: '제빵소' }).id;
  const result = D.plan(state.deliveries, org);
  assert.deepEqual(result.fixedIssues, []);
  assert.deepEqual(result.unplaced, []);
  assert.equal(result.changes.find(c => c.id === b).to, 500);
  assert.equal(result.changes.some(c => c.id === a), false);
});
test('counterparty approval, conflict protection and revision checks', () => {
  const { state, owner, supplier, body, run } = setup();
  const a = run(supplier, '/api/deliveries', body).id;
  assert.throws(() => run(supplier, '/api/deliveries/' + a + '/respond', { revision: 1, action: 'accept' }), /상대방/);
  run(owner, '/api/deliveries/' + a + '/respond', { revision: 1, action: 'accept' });
  const b = run(supplier, '/api/deliveries', body).id;
  assert.throws(() => run(owner, '/api/deliveries/' + b + '/respond', { revision: 1, action: 'accept' }), e => e.status === 409);
  assert.throws(() => run(owner, '/api/deliveries/' + a + '/complete', { revision: 1 }), e => e.status === 409);
  run(owner, '/api/deliveries/' + a + '/complete', { revision: 2 });
  assert.equal(state.deliveries.find(d => d.id === a).state, 'delivered');
});
test('pending edits and rejected reschedules preserve the confirmed slot', () => {
  const { state, owner, supplier, body, run } = setup();
  const id = run(supplier, '/api/deliveries', body).id;
  run(supplier, '/api/deliveries/' + id + '/edit', { ...body, item: '원두 2박스', revision: 1 });
  assert.throws(() => run(owner, '/api/deliveries/' + id + '/edit', { ...body, revision: 2 }), e => e.status === 403);
  run(owner, '/api/deliveries/' + id + '/respond', { revision: 2, action: 'accept' });
  run(supplier, '/api/deliveries/' + id + '/propose', { revision: 3, start: 520 });
  run(owner, '/api/deliveries/' + id + '/respond', { revision: 4, action: 'reject' });
  const d = state.deliveries.find(x => x.id === id);
  assert.equal(d.start, 480); assert.equal(d.state, 'confirmed'); assert.equal(d.item, '원두 2박스');
});
test('invites are one-use and supplier views hide other suppliers', () => {
  const { state, owner, supplier, body, run } = setup();
  const other = D.register(state, { email: 'other@example.org', name: '다른 담당', role: 'supplier', orgName: '다른 업체' });
  const code = run(owner, '/api/invites', { kind: 'supplier' }).code;
  run(other, '/api/connect', { code });
  assert.throws(() => run(supplier, '/api/connect', { code }), /초대 코드/);
  const id = run(other, '/api/deliveries', body).id;
  run(owner, '/api/deliveries/' + id + '/respond', { revision: 1, action: 'accept' });
  const view = D.view(state, state.users.find(u => u.id === supplier.id));
  assert.equal(view.deliveries.length, 0); assert.equal(view.busy.length, 1);
  assert.equal(view.busy[0].item, undefined);
  assert.throws(() => run(supplier, '/api/deliveries/' + id + '/lock', { revision: 2, locked: true }), e => e.status === 403);
});
test('settings cannot remove resources used by active deliveries', () => {
  const { owner, org, body, run } = setup();
  run(owner, '/api/deliveries', body);
  assert.throws(() => run(owner, '/api/settings', { ...org, categories: [org.categories[0]] }), /삭제/);
  assert.throws(() => run(owner, '/api/settings', { ...org, resources: org.resources.map(r => ({ ...r, x: 99 })) }), /가로 위치/);
});
