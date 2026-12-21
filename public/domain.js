/* Shared scheduling and workflow rules. The server is the authority in live mode. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./holiday-data.js'));
  else root.BrewDomain = factory(root.BrewHolidays);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (holidays) {
  'use strict';
  const uid = () => globalThis.crypto.randomUUID();
  const fail = (message, status = 400) => { const e = new Error(message); e.status = status; throw e; };
  const clean = (v, max = 80) => String(v == null ? '' : v).trim().slice(0, max);
  const integer = (v, min, max, label) => {
    if (v === '' || v == null || !Number.isInteger(Number(v)) || Number(v) < min || Number(v) > max) fail(label + ' 값을 확인해 주세요.');
    return Number(v);
  };
  const dateOK = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
  const seoulDate = (d = new Date()) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map(x => [x.type, x.value]));
    return p.year + '-' + p.month + '-' + p.day;
  };
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  function calendarWarnings(day) {
    if (!dateOK(day)) return [];
    const result = [], weekday = new Date(day + 'T12:00:00Z').getUTCDay();
    if (weekday === 0 || weekday === 6) result.push('주말');
    if (holidays.dates[day]) result.push(holidays.dates[day]);
    else if (!holidays.years.includes(Number(day.slice(0, 4)))) result.push('해당 연도 공휴일 정보 확인 필요');
    return result;
  }
  const time = m => m == null ? '미배치' : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const minute = s => { const a = /^(\d{2}):(\d{2})$/.exec(s || ''); return a && +a[1] < 24 && +a[2] < 60 ? +a[1] * 60 + +a[2] : null; };
  const defaults = () => {
    const people = { id: uid(), name: '검수 인력', capacity: 1, x: 40, y: 27 };
    const cold = { id: uid(), name: '냉장 검수대', capacity: 1, x: 76, y: 27 };
    const dry = { id: uid(), name: '상온 검수대', capacity: 1, x: 74, y: 73 };
    return {
      open: 480, close: 1080, resources: [people, cold, dry],
      categories: [
        { id: uid(), name: '냉장', duration: 20, req: { [people.id]: 1, [cold.id]: 1 } },
        { id: uid(), name: '상온', duration: 15, req: { [people.id]: 1, [dry.id]: 1 } },
        { id: uid(), name: '냉동', duration: 25, req: { [people.id]: 1, [cold.id]: 1 } }
      ]
    };
  };
  const empty = () => ({ version: 1, users: [], orgs: [], links: [], invites: [], deliveries: [], audit: [] });
  const side = u => u.role === 'supplier' ? 'supplier' : 'store';
  const orgFor = (s, id) => s.orgs.find(o => o.id === id) || fail('매장을 찾을 수 없습니다.', 404);
  const userFor = (s, id) => s.users.find(u => u.id === id) || fail('로그인이 필요합니다.', 401);
  const linked = (s, a, b) => s.links.some(l => l.storeId === a && l.supplierId === b);
  const audit = (s, u, action, id, detail = {}) => {
    s.audit.push({ id: uid(), actorId: u.id, orgId: u.orgId, action, targetId: id, at: new Date().toISOString(), ...detail });
    if (s.audit.length > 10000) s.audit.splice(0, s.audit.length - 10000);
  };
  const publicOrg = o => ({ id: o.id, kind: o.kind, name: o.name, open: o.open, close: o.close, resources: o.resources, categories: o.categories,
    closedWeekdays: o.closedWeekdays || [], closedDates: o.closedDates || [] });
  const publicUser = u => ({ id: u.id, name: u.name, role: u.role, orgId: u.orgId, email: u.email });
  function register(s, b, passwordHash) {
    const email = clean(b.email, 254).toLowerCase(), name = clean(b.name, 50);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) fail('이름과 이메일을 확인해 주세요.');
    if (s.users.some(u => u.email === email)) fail('이미 가입한 이메일입니다.', 409);
    let role = b.role, orgId;
    if (role === 'staff') {
      const inv = consumeInvite(s, b.inviteCode, 'staff');
      orgId = inv.storeId;
    } else {
      if (!['owner', 'supplier'].includes(role)) fail('가입 유형을 확인해 주세요.');
      const orgName = clean(b.orgName, 60);
      if (!orgName) fail('매장 또는 업체 이름을 입력해 주세요.');
      orgId = uid();
      s.orgs.push({ id: orgId, kind: role === 'owner' ? 'store' : 'supplier', name: orgName, ...(role === 'owner' ? defaults() : {}) });
    }
    const u = { id: uid(), email, name, role, orgId, passwordHash };
    s.users.push(u); audit(s, u, '가입', orgId); return publicUser(u);
  }
  function consumeInvite(s, code, kind) {
    const i = s.invites.find(x => x.code === clean(code, 64) && x.kind === kind && !x.used && x.expiresAt > Date.now());
    if (!i) fail('초대 코드가 만료됐거나 올바르지 않습니다.');
    i.used = true; return i;
  }
  function view(s, u) {
    const mine = orgFor(s, u.orgId);
    const storeIds = side(u) === 'store' ? [u.orgId] : s.links.filter(l => l.supplierId === u.orgId).map(l => l.storeId);
    const stores = s.orgs.filter(o => storeIds.includes(o.id)).map(publicOrg);
    const suppliers = side(u) === 'store' ? s.orgs.filter(o => o.kind === 'supplier' && linked(s, u.orgId, o.id)).map(o => ({ id: o.id, name: o.name })) : [];
    const deliveries = s.deliveries.filter(d => storeIds.includes(d.storeId) && (side(u) === 'store' || d.supplierId === u.orgId))
      .map(d => ({ ...d, history: s.audit.filter(a => a.targetId === d.id).map(a => ({ id: a.id, action: a.action, at: a.at,
        actor: s.users.find(x => x.id === a.actorId)?.name || '담당자', reason: a.reason || '', from: a.from, to: a.to })) }));
    const busy = side(u) === 'supplier' ? s.deliveries.filter(d => storeIds.includes(d.storeId) && d.supplierId !== u.orgId && d.confirmedStart != null && ['confirmed', 'pending', 'delivered'].includes(d.state)).map(d => ({ id: d.id, storeId: d.storeId, date: d.confirmedDate || d.date, start: d.confirmedStart, duration: d.duration, req: d.req })) : [];
    const history = side(u) === 'store' ? s.audit.filter(a => a.orgId === u.orgId).slice(-40).reverse().map(a => ({ action: a.action, targetId: a.targetId, at: a.at })) : [];
    return { user: publicUser(u), org: publicOrg(mine), stores, suppliers, deliveries, busy, history };
  }
  function validateSlot(d, o) {
    if (!dateOK(d.date)) fail('날짜를 확인해 주세요.');
    if ((o.closedDates || []).includes(d.date) || (o.closedWeekdays || []).includes(new Date(d.date + 'T12:00:00Z').getUTCDay()))
      fail('매장 휴무일에는 입고를 배정할 수 없습니다.', 409);
    integer(d.windowStart, 0, 1439, '가능 시작'); integer(d.windowEnd, 1, 1440, '가능 종료');
    integer(d.duration, 5, 240, '작업 시간');
    integer(d.start, 0, 1439, '입고 시작');
    if (d.windowEnd - d.windowStart < d.duration || d.start < d.windowStart || d.start + d.duration > d.windowEnd) fail('가능 시간 안에 작업 전체가 들어가야 합니다.');
    if (d.start < o.open || d.start + d.duration > o.close) fail('매장 수령 가능 시간 안에 배치해 주세요.');
  }
  const slot = (date, start) => ({ date, start });
  const confirmedSlot = d => d.confirmedStart == null ? null : slot(d.confirmedDate || d.date, d.confirmedStart);
  const slotNumber = x => Date.parse(x.date + 'T00:00:00Z') / 60000 + x.start;
  function predecessorCheck(s, d, proposed, strict = false) {
    if (!d.dependsOn) return;
    const seen = new Set([d.id]); let link = d.dependsOn;
    while (link) {
      if (seen.has(link)) fail('선행 일정이 순환할 수 없습니다.');
      seen.add(link); link = s.deliveries.find(x => x.id === link && x.storeId === d.storeId)?.dependsOn;
    }
    const prev = s.deliveries.find(x => x.id === d.dependsOn && x.storeId === d.storeId && x.state !== 'cancelled');
    if (!prev) fail('선행 일정이 없거나 취소됐습니다.', 409);
    const p = confirmedSlot(prev) || slot(prev.date, prev.start);
    if (slotNumber(proposed) < slotNumber(p) + prev.duration) fail('선행 일정이 끝난 뒤로 배정해 주세요.', 409);
    if (strict && prev.confirmedStart == null) fail('선행 일정이 먼저 확정되어야 합니다.', 409);
  }
  function downstreamWarnings(s, d, proposed) {
    return s.deliveries.filter(x => x.dependsOn === d.id && x.state !== 'cancelled')
      .filter(x => slotNumber(confirmedSlot(x) || slot(x.date, x.start)) < slotNumber(proposed) + d.duration);
  }
  function fits(start, duration, req, resources, blocks) {
    if (start == null) return false;
    const end = start + duration;
    for (const r of resources) {
      const need = Number(req[r.id] || 0);
      if (!need) continue;
      if (need > r.capacity) return false;
      const points = [[start, need], [end, -need]];
      for (const b of blocks) {
        if (b.start == null || b.start >= end || b.start + b.duration <= start) continue;
        const n = Number(b.req[r.id] || 0);
        if (n) points.push([Math.max(start, b.start), n], [Math.min(end, b.start + b.duration), -n]);
      }
      points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let used = 0;
      for (const p of points) { used += p[1]; if (used > r.capacity) return false; }
    }
    return true;
  }
  function effective(d) { return d.confirmedStart != null ? d.confirmedStart : d.start; }
  function proposedIssues(ds, o, extra = []) {
    const active = ds.filter(d => d.state !== 'cancelled');
    const result = {};
    for (const d of active) {
      const blocks = active.filter(x => x.id !== d.id).map(x => ({ start: x.start, duration: x.duration, req: x.req })).concat(extra.filter(x => x.id !== d.id));
      result[d.id] = !fits(d.start, d.duration, d.req, o.resources, blocks);
    }
    return result;
  }
  function candidateTimes(d, o, blocks) {
    const lo = Math.max(d.windowStart, o.open), hi = Math.min(d.windowEnd, o.close) - d.duration;
    if (hi < lo) return [];
    const set = new Set([lo, hi, d.start]);
    for (let t = Math.ceil(lo / 5) * 5; t <= hi; t += 5) set.add(t);
    for (const b of blocks) if (b.start != null) { set.add(b.start + b.duration); set.add(b.start - d.duration); }
    return Array.from(set).filter(t => Number.isInteger(t) && t >= lo && t <= hi && fits(t, d.duration, d.req, o.resources, blocks))
      .sort((a, b) => Math.abs(a - d.start) - Math.abs(b - d.start) || a - b);
  }
  function plan(ds, o, extra = []) {
    const active = ds.filter(d => d.state !== 'cancelled');
    const fixed = active.filter(d => d.locked || d.state === 'delivered');
    const moving = active.filter(d => !d.locked && d.state !== 'delivered').sort((a, b) =>
      (a.windowEnd - a.windowStart - a.duration) - (b.windowEnd - b.windowStart - b.duration) || a.start - b.start);
    let beam = [{ blocks: fixed.map(d => ({ start: d.start, duration: d.duration, req: d.req })).concat(extra), times: {}, missing: 0, shift: 0, changes: 0 }];
    for (const d of moving) {
      const next = [];
      for (const b of beam) {
        const options = candidateTimes(d, o, b.blocks).slice(0, 14);
        for (const t of options.concat([null])) {
          next.push({
            blocks: t == null ? b.blocks : b.blocks.concat([{ start: t, duration: d.duration, req: d.req }]),
            times: { ...b.times, [d.id]: t },
            missing: b.missing + (t == null ? 1 : 0),
            shift: b.shift + (t == null ? 0 : Math.abs(t - d.start)),
            changes: b.changes + (t !== d.start ? 1 : 0)
          });
        }
      }
      next.sort((a, b) => a.missing - b.missing || a.shift - b.shift || a.changes - b.changes);
      beam = next.slice(0, 48);
    }
    const best = beam[0];
    const changes = moving.filter(d => best.times[d.id] != null && best.times[d.id] !== d.start)
      .map(d => ({ id: d.id, from: d.start, to: best.times[d.id], revision: d.revision }));
    const unplaced = moving.filter(d => best.times[d.id] == null).map(d => d.id);
    const fixedIssues = proposedIssues(fixed, o, extra);
    return { changes, unplaced, fixedIssues: fixed.filter(d => fixedIssues[d.id]).map(d => d.id) };
  }
  function settings(o, b) {
    const name = clean(b.name, 60), open = integer(b.open, 0, 1439, '시작'), close = integer(b.close, 1, 1440, '종료');
    if (!name || close <= open) fail('매장 이름과 수령 시간을 확인해 주세요.');
    if (!Array.isArray(b.resources) || !b.resources.length || b.resources.length > 12) fail('자원은 1~12개로 설정해 주세요.');
    const resources = b.resources.map((r, i) => ({ id: clean(r.id, 80) || uid(), name: clean(r.name, 40),
      capacity: integer(r.capacity, 1, 20, '수용량'), x: integer(r.x ?? (40 + (i % 3) * 15), 12, 88, '가로 위치'),
      y: integer(r.y ?? (25 + (i % 3) * 23), 15, 85, '세로 위치') }));
    if (resources.some(r => !r.name) || new Set(resources.map(r => r.id)).size !== resources.length) fail('자원 이름과 식별자를 확인해 주세요.');
    if (!Array.isArray(b.categories) || !b.categories.length || b.categories.length > 20) fail('품목 유형은 1~20개로 설정해 주세요.');
    const categories = b.categories.map(c => {
      const req = {};
      for (const r of resources) { const n = Number((c.req || {})[r.id] || 0); if (n) req[r.id] = integer(n, 1, r.capacity, '필요 자원'); }
      if (!clean(c.name, 40) || !Object.keys(req).length) fail('품목 유형 이름과 필요 자원을 입력해 주세요.');
      return { id: clean(c.id, 80) || uid(), name: clean(c.name, 40), duration: integer(c.duration, 5, 240, '기본 작업 시간'), req };
    });
    if (new Set(categories.map(c => c.id)).size !== categories.length) fail('품목 유형 식별자가 중복됩니다.');
    if (b.closedWeekdays != null && !Array.isArray(b.closedWeekdays)) fail('휴무 요일을 확인해 주세요.');
    const closedWeekdays = b.closedWeekdays == null ? (o.closedWeekdays || []) : b.closedWeekdays.map(x => integer(x, 0, 6, '휴무 요일'));
    const closedDates = b.closedDates == null ? (o.closedDates || []) : b.closedDates;
    if (!Array.isArray(closedDates) || closedDates.length > 100 || closedDates.some(x => !dateOK(x))) fail('휴무일 날짜를 확인해 주세요.');
    return { ...o, name, open, close, resources, categories, closedWeekdays: [...new Set(closedWeekdays)], closedDates: [...new Set(closedDates)] };
  }
  function execute(s, actorId, method, path, b = {}) {
    const u = userFor(s, actorId), me = orgFor(s, u.orgId), mySide = side(u);
    if (method === 'GET' && path === '/api/state') return view(s, u);
    if (method === 'POST' && path === '/api/invites') {
      if (u.role !== 'owner') fail('매장 관리자만 초대할 수 있습니다.', 403);
      const kind = b.kind === 'staff' ? 'staff' : 'supplier';
      const code = uid().replace(/-/g, '').slice(0, 16).toUpperCase();
      s.invites.push({ code, kind, storeId: me.id, expiresAt: Date.now() + 7 * 86400000, used: false });
      audit(s, u, '초대 코드 생성', me.id); return { code, kind };
    }
    if (method === 'POST' && path === '/api/connect') {
      if (u.role !== 'supplier') fail('납품업체 계정에서 연결해 주세요.', 403);
      const inv = consumeInvite(s, b.code, 'supplier');
      if (!linked(s, inv.storeId, me.id)) s.links.push({ storeId: inv.storeId, supplierId: me.id });
      audit(s, u, '매장 연결', inv.storeId); return { ok: true };
    }
    if (method === 'POST' && path === '/api/settings') {
      if (u.role !== 'owner') fail('매장 관리자만 설정할 수 있습니다.', 403);
      const updated = settings(me, b);
      const ids = new Set(updated.resources.map(r => r.id));
      const cats = new Set(updated.categories.map(c => c.id));
      if (s.deliveries.some(d => d.storeId === me.id && d.state !== 'cancelled' && (Object.keys(d.req).some(id => !ids.has(id)) || !cats.has(d.categoryId)))) fail('기존 일정에서 사용하는 자원이나 품목 유형은 삭제할 수 없습니다.');
      if (s.deliveries.some(d => d.storeId === me.id && d.state !== 'cancelled' && updated.resources.some(r => (d.req[r.id] || 0) > r.capacity))) fail('기존 일정의 필요 수량보다 자원 수용량을 줄일 수 없습니다.');
      const confirmed = s.deliveries.filter(d => d.storeId === me.id && d.confirmedStart != null && d.state !== 'cancelled');
      for (const d of confirmed) {
        const day = d.confirmedDate || d.date;
        if (updated.closedDates.includes(day) || updated.closedWeekdays.includes(new Date(day + 'T12:00:00Z').getUTCDay()))
          fail('기존 확정 일정이 있는 날짜는 휴무일로 지정할 수 없습니다.');
        if (d.confirmedStart < updated.open || d.confirmedStart + d.duration > updated.close ||
          !fits(d.confirmedStart, d.duration, d.req, updated.resources, confirmed.filter(x => x.id !== d.id && (x.confirmedDate || x.date) === (d.confirmedDate || d.date)).map(x => ({ start: x.confirmedStart, duration: x.duration, req: x.req }))))
          fail('변경한 설정이 기존 확정 일정과 충돌합니다.');
      }
      s.orgs[s.orgs.indexOf(me)] = updated; audit(s, u, '매장 설정 변경', me.id); return { ok: true };
    }
    if (method === 'POST' && path === '/api/deliveries') {
      const storeId = mySide === 'store' ? me.id : clean(b.storeId, 80);
      const o = orgFor(s, storeId);
      if (o.kind !== 'store' || (mySide === 'supplier' && !linked(s, storeId, me.id))) fail('연결된 매장을 선택해 주세요.', 403);
      const supplierId = mySide === 'supplier' ? me.id : (clean(b.supplierId, 80) || null);
      if (supplierId && !linked(s, storeId, supplierId)) fail('연결된 납품업체를 선택해 주세요.');
      const supplierName = supplierId ? orgFor(s, supplierId).name : clean(b.supplierName, 60);
      const cat = o.categories.find(c => c.id === b.categoryId);
      if (!supplierName || !cat || !clean(b.item, 80)) fail('업체, 품목, 유형을 입력해 주세요.');
      const d = {
        id: uid(), storeId, supplierId, supplierName, item: clean(b.item, 80), categoryId: cat.id,
        date: clean(b.date, 10), windowStart: integer(b.windowStart, 0, 1439, '가능 시작'),
        windowEnd: integer(b.windowEnd, 1, 1440, '가능 종료'), duration: integer(b.duration, 5, 240, '작업 시간'),
        start: integer(b.start, 0, 1439, '입고 시작'), req: { ...cat.req }, confirmedStart: null,
        state: 'pending', pendingBy: mySide, locked: false, revision: 1,
        quantity: integer(b.quantity ?? 1, 1, 100000, '포장 수량'),
        amount: integer(b.amount || 0, 0, 1000000000, '거래 금액'), notes: clean(b.notes, 500),
        assignee: clean(b.assignee, 50), dependsOn: clean(b.dependsOn, 80) || null, comments: [],
        externalId: clean(b.externalId, 100) || null, updatedAt: new Date().toISOString()
      };
      validateSlot(d, o);
      if (d.dependsOn && mySide === 'supplier' && !s.deliveries.some(x => x.id === d.dependsOn && x.supplierId === me.id)) fail('접근할 수 없는 선행 일정입니다.', 403);
      predecessorCheck(s, d, slot(d.date, d.start));
      if (s.deliveries.filter(x => x.storeId === storeId && x.date === d.date && x.state !== 'cancelled').length >= 40) fail('하루 최대 40건까지 등록할 수 있습니다.');
      if (d.externalId && supplierId && s.deliveries.some(x => x.storeId === storeId && x.supplierId === supplierId && x.externalId === d.externalId)) fail('이미 등록된 외부 식별자입니다.', 409);
      s.deliveries.push(d); audit(s, u, '납품 제안 등록', d.id, { to: slot(d.date, d.start) }); return { id: d.id, calendarWarnings: calendarWarnings(d.date) };
    }
    if (method === 'POST' && path === '/api/plan') {
      if (mySide !== 'store') fail('매장에서만 전체 일정을 배치할 수 있습니다.', 403);
      if (!dateOK(b.date)) fail('날짜를 확인해 주세요.');
      return plan(s.deliveries.filter(d => d.storeId === me.id && d.date === b.date), me);
    }
    if (method === 'POST' && path === '/api/plan/apply') {
      if (mySide !== 'store' || !Array.isArray(b.changes) || b.changes.length > 40) fail('배치 요청을 확인해 주세요.', 403);
      const changes = b.changes.map(c => {
        const d = s.deliveries.find(x => x.id === c.id && x.storeId === me.id);
        if (!d || d.locked || ['cancelled', 'delivered'].includes(d.state) || d.revision !== c.revision) fail('일정이 변경됐습니다. 다시 배치해 주세요.', 409);
        const start = integer(c.to, 0, 1439, '입고 시작'); validateSlot({ ...d, start }, me); return { d, start };
      });
      if (new Set(changes.map(x => x.d.id)).size !== changes.length) fail('중복 일정입니다.');
      const projected = { ...s, deliveries: s.deliveries.map(d => {
        const change = changes.find(x => x.d.id === d.id);
        return change ? { ...d, start: change.start, confirmedStart: null, confirmedDate: null } : d;
      }) };
      for (const x of changes) predecessorCheck(projected, x.d, slot(x.d.date, x.start));
      const downstreamCount = changes.reduce((n, x) => n + downstreamWarnings(projected, x.d, slot(x.d.date, x.start)).length, 0);
      for (const x of changes) {
        const from = slot(x.d.date, x.d.start); x.d.start = x.start; x.d.state = 'pending'; x.d.pendingBy = 'store'; x.d.revision++; x.d.updatedAt = new Date().toISOString();
        audit(s, u, '배치 변경 제안', x.d.id, { reason: '자원 겹침 자동 배치', from, to: slot(x.d.date, x.start) });
      }
      return { ok: true, downstreamWarnings: downstreamCount };
    }
    if (method === 'POST' && path === '/api/deliveries/bulk-propose') {
      if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40 || new Set(b.items.map(x => x.id)).size !== b.items.length) fail('일괄 일정 선택을 확인해 주세요.');
      const days = integer(b.days, -30, 30, '이동 일수'), reason = clean(b.reason, 500);
      if (!days || !reason) fail('이동 일수와 변경 사유를 입력해 주세요.');
      const changes = b.items.map(x => {
        const d = s.deliveries.find(y => y.id === x.id);
        if (!d || (mySide === 'store' ? d.storeId !== me.id : d.supplierId !== me.id)) fail('접근 권한이 없습니다.', 403);
        if (d.locked || ['cancelled', 'delivered'].includes(d.state) || d.revision !== Number(x.revision)) fail('고정되었거나 변경된 일정입니다. 다시 확인해 주세요.', 409);
        const date = addDays(d.date, days), o = orgFor(s, d.storeId);
        validateSlot({ ...d, date }, o);
        return { d, date };
      });
      const projected = { ...s, deliveries: s.deliveries.map(d => {
        const change = changes.find(x => x.d.id === d.id);
        return change ? { ...d, date: change.date, confirmedStart: null, confirmedDate: null } : d;
      }) };
      for (const { d, date } of changes) predecessorCheck(projected, d, slot(date, d.start));
      const warnings = changes.reduce((n, x) => n + downstreamWarnings(projected, x.d, slot(x.date, x.d.start)).length, 0);
      for (const { d, date } of changes) {
        const from = slot(d.date, d.start); if (d.confirmedStart != null && !d.confirmedDate) d.confirmedDate = d.date;
        d.date = date; d.state = 'pending'; d.pendingBy = mySide; d.revision++; d.updatedAt = new Date().toISOString();
        audit(s, u, '일괄 변경 제안', d.id, { reason, from, to: slot(date, d.start) });
      }
      return { count: changes.length, downstreamWarnings: warnings,
        calendarWarnings: [...new Set(changes.map(x => x.date))].map(date => ({ date, warnings: calendarWarnings(date) })).filter(x => x.warnings.length) };
    }
    const m = /^\/api\/deliveries\/([^/]+)\/(propose|respond|complete|cancel|lock|edit|comment)$/.exec(path);
    if (method === 'POST' && m) {
      const d = s.deliveries.find(x => x.id === m[1]);
      if (!d) fail('일정을 찾을 수 없습니다.', 404);
      if ((mySide === 'store' && d.storeId !== me.id) || (mySide === 'supplier' && d.supplierId !== me.id)) fail('접근 권한이 없습니다.', 403);
      if (m[2] === 'comment') {
        const text = clean(b.text, 2000); if (!text) fail('댓글을 입력해 주세요.');
        d.comments ||= []; if (d.comments.length >= 200) fail('댓글은 200개까지 작성할 수 있습니다.');
        d.comments.push({ id: uid(), actor: u.name, at: new Date().toISOString(), text });
        audit(s, u, '댓글 작성', d.id); return { ok: true };
      }
      if (d.revision !== Number(b.revision)) fail('다른 사용자가 일정을 변경했습니다. 새로고침해 주세요.', 409);
      const o = orgFor(s, d.storeId), action = m[2];
      if (['cancelled', 'delivered'].includes(d.state)) fail('종료된 일정은 변경할 수 없습니다.');
      if (d.locked && ['edit', 'propose'].includes(action)) fail('고정된 일정은 매장에서 고정 해제 후 변경해 주세요.', 409);
      if (action === 'edit') {
        if (d.state !== 'pending' || d.confirmedStart != null || d.pendingBy !== mySide) fail('본인이 등록한 미확정 제안만 수정할 수 있습니다.', 403);
        const cat = o.categories.find(c => c.id === b.categoryId);
        if (!cat || !clean(b.item, 80)) fail('품목과 유형을 확인해 주세요.');
        const next = { ...d, item: clean(b.item, 80), categoryId: cat.id, req: { ...cat.req },
          windowStart: integer(b.windowStart, 0, 1439, '가능 시작'), windowEnd: integer(b.windowEnd, 1, 1440, '가능 종료'),
          duration: integer(b.duration, 5, 240, '작업 시간'), start: integer(b.start, 0, 1439, '입고 시작'),
          quantity: integer(b.quantity ?? d.quantity ?? 1, 1, 100000, '포장 수량'),
          amount: integer(b.amount || 0, 0, 1000000000, '거래 금액'), notes: clean(b.notes, 500), assignee: clean(b.assignee, 50),
          dependsOn: b.dependsOn == null ? d.dependsOn : clean(b.dependsOn, 80) || null };
        if (next.dependsOn && mySide === 'supplier' && !s.deliveries.some(x => x.id === next.dependsOn && x.supplierId === me.id)) fail('접근할 수 없는 선행 일정입니다.', 403);
        validateSlot(next, o); predecessorCheck(s, next, slot(next.date, next.start)); Object.assign(d, next); audit(s, u, '납품 제안 수정', d.id);
      } else if (action === 'propose') {
        const start = integer(b.start, 0, 1439, '입고 시작'), date = b.date || d.date, reason = clean(b.reason, 500);
        if (!reason) fail('변경 사유를 입력해 주세요.');
        validateSlot({ ...d, date, start }, o); predecessorCheck(s, d, slot(date, start));
        const from = slot(d.date, d.start), to = slot(date, start), warnings = downstreamWarnings(s, d, to).length;
        if (d.confirmedStart != null && !d.confirmedDate) d.confirmedDate = d.date;
        d.date = date; d.start = start; d.state = 'pending'; d.pendingBy = mySide; audit(s, u, '일정 변경 제안', d.id, { reason, from, to });
        d.revision++; d.updatedAt = new Date().toISOString(); return { ok: true, downstreamWarnings: warnings, calendarWarnings: calendarWarnings(date) };
      } else if (action === 'respond') {
        const manual = !d.supplierId && mySide === 'store';
        if (d.state !== 'pending' || (d.pendingBy === mySide && !manual)) fail('상대방의 확인이 필요한 제안입니다.', 403);
        if (b.action === 'accept') {
          validateSlot(d, o);
          predecessorCheck(s, d, slot(d.date, d.start), true);
          if (downstreamWarnings(s, d, slot(d.date, d.start)).some(x => x.confirmedStart != null)) fail('후속 확정 일정과 충돌합니다. 후속 일정을 먼저 조정해 주세요.', 409);
          const blocks = s.deliveries.filter(x => x.id !== d.id && x.storeId === d.storeId && (x.confirmedDate || x.date) === d.date && x.state !== 'cancelled' && x.confirmedStart != null)
            .map(x => ({ start: x.confirmedStart, duration: x.duration, req: x.req }));
          if (!fits(d.start, d.duration, d.req, o.resources, blocks)) fail('확정된 다른 일정과 자원이 겹칩니다. 시간을 조정해 주세요.', 409);
          const from = confirmedSlot(d); d.confirmedStart = d.start; d.confirmedDate = d.date; d.state = 'confirmed'; d.pendingBy = null;
          audit(s, u, manual ? '외부 확인 후 확정' : '제안 승인', d.id, { from, to: slot(d.date, d.start) });
        } else if (b.action === 'reject') {
          if (d.confirmedStart != null) { d.start = d.confirmedStart; d.date = d.confirmedDate || d.date; d.state = 'confirmed'; }
          else d.state = 'cancelled';
          d.pendingBy = null; audit(s, u, '제안 반려', d.id);
        } else fail('응답 유형을 확인해 주세요.');
      } else if (action === 'complete') {
        if (mySide !== 'store' || d.state !== 'confirmed') fail('확정된 일정만 매장에서 완료할 수 있습니다.', 403);
        d.state = 'delivered'; audit(s, u, '입고 완료', d.id);
      } else if (action === 'cancel') {
        if (mySide !== 'store') fail('매장에서 취소할 수 있습니다.', 403);
        d.state = 'cancelled'; d.pendingBy = null; audit(s, u, '일정 취소', d.id);
      } else if (action === 'lock') {
        if (mySide !== 'store') fail('매장에서 고정할 수 있습니다.', 403);
        d.locked = Boolean(b.locked); audit(s, u, d.locked ? '시간 고정' : '시간 고정 해제', d.id);
      }
      d.revision++; d.updatedAt = new Date().toISOString(); return { ok: true };
    }
    fail('요청을 찾을 수 없습니다.', 404);
  }
  function demo() {
    const s = empty(), store = { id: uid(), kind: 'store', name: '모퉁이 카페', ...defaults() };
    const a = { id: uid(), kind: 'supplier', name: '온유 로스터스' }, b = { id: uid(), kind: 'supplier', name: '새벽 목장' };
    const branch = { id: uid(), kind: 'store', name: '모퉁이 카페 서촌점', ...defaults() };
    s.orgs.push(store, a, b, branch);
    const users = [
      { id: uid(), role: 'owner', orgId: store.id, name: '매장 관리자', email: 'store@example.invalid' },
      { id: uid(), role: 'supplier', orgId: a.id, name: '납품 담당자', email: 'supplier@example.invalid' }
    ];
    s.users.push(...users); s.links.push({ storeId: store.id, supplierId: a.id }, { storeId: store.id, supplierId: b.id }, { storeId: branch.id, supplierId: a.id });
    const date = seoulDate();
    function seed(item, catIndex, supplier, start, ws, we, duration, confirmed, extra = {}) {
      const c = store.categories[catIndex];
      const d = { id: uid(), storeId: store.id, supplierId: supplier && supplier.id || null,
        supplierName: supplier ? supplier.name : '동네 베이커리', item, categoryId: c.id, date, windowStart: ws, windowEnd: we,
        duration, start, req: { ...c.req }, confirmedStart: confirmed ? start : null, confirmedDate: confirmed ? date : null,
        assignee: '', dependsOn: null, comments: [],
        state: confirmed ? 'confirmed' : 'pending', pendingBy: confirmed ? null : 'store',
        locked: confirmed, revision: 1, quantity: 1, amount: 0, notes: '', externalId: null, updatedAt: new Date().toISOString(), ...extra };
      s.deliveries.push(d); return d;
    }
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date());
    const now = minute(clock), base = Math.max(480, Math.min(930, Math.floor(now / 5) * 5 - 35));
    const milk = seed('우유·유제품', 0, b, base, base, base + 70, 25, true,
      { assignee: '김서윤', quantity: 8, ...(now >= base + 25 ? { state: 'delivered' } : {}) });
    seed('원두 정기 납품', 1, a, base + 10, base + 10, base + 60, 20, false, { assignee: '박지호', quantity: 3 });
    seed('베이커리 재료', 1, null, base + 55, base + 45, base + 105, 20, true, { assignee: '김서윤', quantity: 6 });
    seed('냉동 베리', 2, b, base + 105, base + 90, base + 145, 25, false,
      { assignee: '이수민', quantity: 4, confirmedStart: base + 100, confirmedDate: date, pendingBy: 'supplier' });
    const tomorrow = addDays(date, 1);
    const next = seed('원두 추가 납품', 1, a, 540, 510, 630, 20, true, { date: tomorrow, confirmedDate: tomorrow, assignee: '박지호', locked: false });
    seed('원두 검수 후 진열', 1, a, 570, 550, 660, 15, false, { date: tomorrow, assignee: '김서윤', dependsOn: next.id });
    seed('유제품 보충', 0, b, 600, 570, 690, 25, true, { date: addDays(date, 3), confirmedDate: addDays(date, 3), assignee: '이수민', locked: false });
    seed('서촌점 원두 납품', 1, a, base + 60, base + 45, base + 115, 20, true,
      { storeId: branch.id, categoryId: branch.categories[1].id, req: { ...branch.categories[1].req }, assignee: '정하린', locked: false });
    for (const d of s.deliveries) audit(s, users[0], '체험 일정 등록', d.id, { to: slot(d.date, d.start) });
    return { state: s, actors: { store: users[0].id, supplier: users[1].id } };
  }
  return { uid, fail, clean, dateOK, seoulDate, addDays, calendarWarnings, time, minute, defaults, empty, register, publicUser, view, execute,
    fits, effective, proposedIssues, candidateTimes, plan, validateSlot, confirmedSlot, downstreamWarnings, demo };
});
