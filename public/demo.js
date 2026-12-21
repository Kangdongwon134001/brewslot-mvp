(function (root) {
  'use strict';
  const KEY = 'brewslot-demo-v1';
  let cache;
  function load() {
    if (cache) return cache;
    try {
      const v = JSON.parse(localStorage.getItem(KEY));
      if (v?.state?.version === 1 && v.actors?.store && v.actors?.supplier) {
        const names = ['우유·유제품', '원두 정기 납품', '베이커리 재료', '냉동 베리'];
        if (!v.state.audit.length && v.state.deliveries.length === 4 && names.every((n, i) => v.state.deliveries[i].item === n)) {
          cache = BrewDomain.demo(); save(); return cache;
        }
        return cache = v;
      }
    } catch {}
    cache = BrewDomain.demo(); save(); return cache;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch {} }
  function reset() { cache = BrewDomain.demo(); save(); return cache; }
  function request(role, method, path, body = {}) {
    const v = load(), actor = v.actors[role];
    if (path === '/api/import' && method === 'POST') {
      if (role !== 'store') BrewDomain.fail('매장 계정에서 가져와 주세요.', 403);
      if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length > 40) BrewDomain.fail('1~40행을 가져올 수 있습니다.');
      const copy = structuredClone(v.state);
      body.rows.forEach((r, i) => {
        try { BrewDomain.execute(copy, actor, 'POST', '/api/deliveries', r); }
        catch (e) { e.message = (i + 2) + '행 ' + e.message; throw e; }
      });
      v.state = copy; save(); return { count: body.rows.length };
    }
    const copy = structuredClone(v.state);
    const result = BrewDomain.execute(copy, actor, method, path, body);
    if (method !== 'GET') { v.state = copy; save(); }
    return result;
  }
  function reload() { cache = undefined; return load(); }
  root.BrewDemo = { request, reset, load, reload };
})(globalThis);
