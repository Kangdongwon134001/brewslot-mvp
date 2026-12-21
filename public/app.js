(function () {
  'use strict';
  const D = BrewDomain, $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = name => '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const button = (label, action, kind = '', ico = '', extra = '') => '<button type="button" class="button ' + kind + '" data-action="' + action + '" ' + extra + '>' + (ico ? icon(ico) : '') + esc(label) + '</button>';
  const fmtDate = (date, options) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', ...options }).format(new Date(date + 'T12:00:00Z'));
  const statusLabel = { pending: '확인 대기', confirmed: '확정', delivered: '입고 완료', cancelled: '취소' };
  let role = 'store', mode = 'demo', view = null, page = 'schedule', date = D.seoulDate(), storeId = '', viewMode = 'time', spaceTime = 510;
  let boardScope = 'day', issueFilter = '', groupBy = 'supplier', lastWorkspaceRole = '', inspectorId = '', inspectorTrigger = null, installPrompt = null;
  const selectedIds = new Set();
  let apiBase = null, token = '', settingsDraft = null, importRows = null, toastTimer, lastDrag = 0, lastSnapshot = '';
  try {
    const configured = localStorage.getItem('brewslot-api');
    apiBase = configured !== null ? configured : (['localhost', '127.0.0.1'].includes(location.hostname) ? location.origin : null);
    token = apiBase !== null ? (sessionStorage.getItem('brewslot-token:' + apiBase) || '') : '';
    role = localStorage.getItem('brewslot-demo-role') === 'supplier' ? 'supplier' : 'store';
  } catch {}
  const isSupplier = () => view?.user.role === 'supplier';
  const selectedStore = () => view?.stores.find(o => o.id === storeId) || view?.stores[0];
  const dayDeliveries = () => (view?.deliveries || []).filter(d => d.storeId === selectedStore()?.id && d.date === date && d.state !== 'cancelled');
  const category = (d, o = selectedStore()) => o?.categories?.find(c => c.id === d.categoryId);
  const tone = (d, o = selectedStore()) => Math.max(0, o?.categories?.findIndex(c => c.id === d.categoryId) ?? 0) % 4;
  const labelTime = d => D.time(d.start) + '–' + D.time(d.start + d.duration);
  const status = (d, conflict = false) => '<span class="status ' + (conflict ? 'conflict' : esc(d.state)) + '">' + esc(conflict ? '자원 겹침' : statusLabel[d.state]) + '</span>';
  const ownSide = () => isSupplier() ? 'supplier' : 'store';
  function toast(message) {
    const el = $('#toast'); el.textContent = message; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }
  function modal(title, html) {
    $('#dialog-title').textContent = title; $('#dialog-body').innerHTML = html;
    $('#dialog-error').hidden = true;
    if (!$('#dialog').open) $('#dialog').showModal();
  }
  function closeModal() { if ($('#dialog').open) $('#dialog').close(); }
  async function confirmCalendar(days) {
    const warnings = [...new Set(days)].map(day => ({ day, reasons: D.calendarWarnings(day) })).filter(x => x.reasons.length);
    if (!warnings.length) return true;
    const dialog = $('#calendar-warning');
    $('#calendar-warning-list').innerHTML = warnings.slice(0, 8).map(x => '<li>' + esc(x.day + ' · ' + x.reasons.join(', ')) + '</li>').join('') +
      (warnings.length > 8 ? '<li>외 ' + (warnings.length - 8) + '일</li>' : '');
    dialog.returnValue = '';
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'continue'), { once: true });
      dialog.showModal();
    });
  }
  function error(e) {
    const text = e?.message || '요청을 처리하지 못했습니다.';
    if ($('#dialog').open) { $('#dialog-error').textContent = text; $('#dialog-error').hidden = false; }
    else if (inspectorId) { $('#inspector-error').textContent = text; $('#inspector-error').hidden = false; }
    else toast(text);
  }
  async function request(method, path, body = {}, auth = true) {
    if (mode === 'demo' && auth) return BrewDemo.request(role, method, path, body);
    if (apiBase === null) throw new Error('먼저 운영 서버 주소를 연결해 주세요.');
    const headers = { 'Content-Type': 'application/json' };
    if (auth && token) headers.Authorization = 'Bearer ' + token;
    let response;
    try { response = await fetch(apiBase + path, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }); }
    catch { throw new Error('서버에 연결할 수 없습니다. 주소와 허용된 사이트 설정을 확인해 주세요.'); }
    let data;
    try { data = await response.json(); } catch { throw new Error('브루슬롯 서버 응답을 확인할 수 없습니다.'); }
    if (!response.ok) throw new Error(data.error || '요청이 거절됐습니다.');
    return data;
  }
  async function refresh() {
    const next = await request('GET', '/api/state');
    const snapshot = JSON.stringify(next);
    view = next; lastSnapshot = snapshot;
    if (!(isSupplier() && storeId === '*') && !view.stores.some(o => o.id === storeId)) storeId = view.stores[0]?.id || '';
    if (!view.user || !selectedStore()) viewMode = 'time';
  }
  async function changed(message) { await refresh(); closeModal(); render(); toast(message); }
  function pendingRevisions() {
    return new Map((view?.deliveries || []).filter(d => d.state === 'pending' && d.pendingBy !== ownSide()).map(d => [d.id, d.revision]));
  }
  function notifyIncoming(before) {
    const incoming = [...pendingRevisions()].filter(([id, revision]) => before.get(id) !== revision).length;
    if (incoming) toast('새 일정 제안 ' + incoming + '건이 도착했습니다.');
  }
  function navItems() {
    return isSupplier()
      ? [['schedule', '납품 일정', 'calendar'], ['list', '납품 요청', 'box'], ['connections', '연결 매장', 'store'], ['integration', '시스템 연동', 'link'], ['commission', '제휴 분석', 'chart']]
      : [['schedule', '입고 일정', 'calendar'], ['list', '납품 목록', 'box'], ['settings', '매장 설정', 'settings'], ['connections', '거래처 연결', 'link'], ['commission', '제휴 분석', 'chart']];
  }
  function header() {
    const items = navItems();
    const workspaceRole = isSupplier() ? 'supplier' : 'store';
    if (workspaceRole !== lastWorkspaceRole) { groupBy = isSupplier() ? 'buyer' : 'supplier'; lastWorkspaceRole = workspaceRole; }
    if (!items.some(x => x[0] === page)) page = 'schedule';
    $('#navigation').innerHTML = items.map(([id, name, ico]) => '<button class="nav-button ' + (page === id ? 'active' : '') + '" data-action="nav" data-page="' + id + '" aria-label="' + esc(name) + '" title="' + esc(name) + '" ' + (page === id ? 'aria-current="page"' : '') + '>' + icon(ico) + '<span>' + esc(name) + '</span></button>').join('');
    $('#workspace-name').textContent = isSupplier() ? '납품업체 운영' : '매장 운영';
    $('#current-page').textContent = items.find(x => x[0] === page)?.[1] || '입고 일정';
    $('#account').innerHTML = '<button class="account-button" data-action="account" aria-label="' + esc(view.org.name + ' 계정 메뉴') + '" title="계정 메뉴"><span class="avatar">' + icon(isSupplier() ? 'truck' : 'store') + '</span><span class="account-copy"><strong>' + esc(view.org.name) + '</strong><small>' + (isSupplier() ? '납품업체 워크스페이스' : '매장 워크스페이스') + '</small></span>' + icon('down') + '</button>';
    $('#modebar').innerHTML = mode === 'demo'
      ? '<div class="mode-inner"><div class="mode-actions"><span class="mode-badge"><i></i>체험 모드</span><div class="segmented" aria-label="체험 역할"><button data-action="demo-role" data-role="store" aria-pressed="' + (role === 'store') + '" class="' + (role === 'store' ? 'active' : '') + '">매장</button><button data-action="demo-role" data-role="supplier" aria-pressed="' + (role === 'supplier') + '" class="' + (role === 'supplier' ? 'active' : '') + '">납품업체</button></div><button class="text-button" data-action="auth">실제 운영</button></div></div>'
      : '<div class="mode-inner"><div class="mode-copy"><strong>운영 계정</strong><span>서버에 저장된 일정입니다.</span></div><button class="text-button" data-action="logout">로그아웃</button></div>';
  }
  function head(title, description, actions = '') {
    return '<div class="page-head"><div><h1>' + esc(title) + '</h1>' + (description ? '<p>' + esc(description) + '</p>' : '') + '</div><div class="actions">' + actions + '</div></div>';
  }
  function storePicker() {
    if (!isSupplier() || view.stores.length < 2) return '';
    return '<label class="field store-picker">매장 선택<select id="store-picker"><option value="*" ' + (storeId === '*' ? 'selected' : '') + '>전체 매장</option>' + view.stores.map(o => '<option value="' + esc(o.id) + '" ' + (o.id === storeId ? 'selected' : '') + '>' + esc(o.name) + '</option>').join('') + '</select></label>';
  }
  const mondayOf = d => D.addDays(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
  function shiftMonth(d, n) {
    const x = new Date(d.slice(0, 7) + '-01T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10);
  }
  function scopeRange() {
    if (boardScope === 'month') {
      const first = date.slice(0, 7) + '-01'; return [first, D.addDays(shiftMonth(first, 1), -1)];
    }
    const first = boardScope === 'week' ? mondayOf(date) : date;
    return [first, boardScope === 'week' ? D.addDays(first, 6) : first];
  }
  function boardDeliveries() {
    const o = selectedStore(); return (view.deliveries || []).filter(d => (isSupplier() && storeId === '*' || d.storeId === o?.id) && d.state !== 'cancelled');
  }
  function currentClock() {
    const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date());
    return { today: D.seoulDate(), minute: D.minute(now) };
  }
  function phaseFor(d, clock) {
    if (d.state === 'delivered') return 'done';
    const confirmed = D.confirmedSlot(d);
    return confirmed && confirmed.date === clock.today && confirmed.start <= clock.minute && confirmed.start + d.duration > clock.minute ? 'active' : 'upcoming';
  }
  function flagsFor(ds) {
    const conflicts = {};
    for (const key of new Set(ds.map(d => d.storeId + '/' + d.date))) {
      const same = ds.filter(d => d.storeId + '/' + d.date === key), o = view.stores.find(s => s.id === same[0].storeId), day = same[0].date;
      const reserved = view.deliveries.filter(d => d.storeId === o.id && d.state !== 'cancelled' && d.confirmedStart != null &&
        (d.confirmedDate || d.date) === day && ((d.confirmedDate || d.date) !== d.date || d.confirmedStart !== d.start))
        .map(d => ({ id: d.id, start: d.confirmedStart, duration: d.duration, req: d.req }));
      Object.assign(conflicts, D.proposedIssues(same, o, view.busy.filter(b => b.storeId === o.id && b.date === day).concat(reserved)));
    }
    const clock = currentClock(), { today, minute } = clock;
    return d => ({
      risk: d.state !== 'delivered' && (Boolean(conflicts[d.id]) || d.date < today || (d.date === today && d.start + d.duration < minute)),
      change: d.state === 'pending' && d.confirmedStart != null,
      approval: d.state === 'pending' && (d.pendingBy !== ownSide() || (!d.supplierId && !isSupplier())),
      phase: phaseFor(d, clock),
      conflict: Boolean(conflicts[d.id])
    });
  }
  function boardSummary(all) {
    const [first, last] = scopeRange(), ds = all.filter(d => d.date >= first && d.date <= last), flags = flagsFor(ds);
    const counts = ['risk', 'change', 'approval'].map(k => ds.filter(d => flags(d)[k]).length);
    const quantity = d => Number(d.quantity || 1), clock = currentClock();
    const progress = all.filter(d => { const day = D.confirmedSlot(d)?.date || d.date; return day >= first && day <= last; });
    const total = progress.reduce((n, d) => n + quantity(d), 0);
    const phases = ['done', 'active', 'upcoming'].map(k => progress.filter(d => phaseFor(d, clock) === k).reduce((n, d) => n + quantity(d), 0));
    const riskBanner = counts[0] ? '<button class="risk-banner" data-action="issue-filter" data-filter="risk">' + icon('alert') + '<span>지연 위험 ' + counts[0] + '건 · 자원 겹침 또는 예정 시간 경과</span><b>일정 확인 ' + icon('chevron') + '</b></button>' : '';
    return '<section class="board-summary" aria-label="납품 현황 요약"><div class="summary-head"><h2>운영 현황</h2>' +
      '<div class="segmented scope-switch" aria-label="현황 기간">' + [['day', '당일'], ['week', '금주'], ['month', '이달']].map(([k, label]) =>
        '<button data-action="scope" data-scope="' + k + '" aria-pressed="' + (boardScope === k) + '" class="' + (boardScope === k ? 'active' : '') + '">' + label + '</button>').join('') + '</div></div>' +
      '<div class="summary-content"><div class="issue-filters">' + [['risk', '지연 위험', 'alert'], ['change', '일정 변경 요청', 'refresh'], ['approval', '승인 대기', 'clock']].map(([key, label, ico], i) =>
        '<button class="issue-filter issue-' + key + (issueFilter === key ? ' active' : '') + '" data-action="issue-filter" data-filter="' + key + '" aria-pressed="' + (issueFilter === key) + '">' + icon(ico) + '<span>' + label + '</span><b>' + counts[i] + '</b></button>').join('') + '</div>' +
      '<div class="progress-summary"><div class="progress-heading"><span>납품 진행 · 포장 단위</span><b>총 ' + total.toLocaleString('ko-KR') + '개 · ' + progress.length + '건</b></div>' +
      '<div class="progress-track" aria-label="완료 ' + phases[0] + '개, 진행 ' + phases[1] + '개, 예정 ' + phases[2] + '개">' +
      phases.map((n, i) => '<i class="phase-' + i + '" style="width:' + (total ? n / total * 100 : 0) + '%"></i>').join('') + '</div>' +
      '<div class="progress-legend">' + ['완료', '진행', '예정'].map((x, i) => '<span><i class="phase-' + i + '"></i>' + x + ' <b>' + phases[i] + '</b></span>').join('') + '</div></div></div>' + riskBanner + '</section>';
  }
  function boardToolbar() {
    const label = viewMode === 'month' || (viewMode === 'list' && boardScope === 'month') ? fmtDate(date, { year: 'numeric', month: 'long' }) : fmtDate(date, { month: 'long', day: 'numeric', weekday: 'short' });
    return '<div class="board-toolbar"><div class="board-date"><button class="icon-button" data-action="board-prev" aria-label="이전 기간"><span class="rotate">' + icon('chevron') + '</span></button>' +
      '<button class="icon-button" data-action="board-next" aria-label="다음 기간">' + icon('chevron') + '</button><strong>' + esc(label) + '</strong>' +
      '<input id="date-picker" type="date" aria-label="날짜 선택" value="' + date + '"><button class="button small" data-action="today">오늘</button></div>' +
      '<div class="segmented board-views" aria-label="일정 보기">' + [['time', '타임라인'], ['week', '주간'], ['month', '월간'], ['list', '목록'], ['space', '공간']].map(([key, label]) =>
        '<button data-action="view-mode" data-mode="' + key + '" aria-pressed="' + (viewMode === key) + '" class="' + (viewMode === key ? 'active' : '') + '">' + label + '</button>').join('') + '</div></div>';
  }
  function phaseClass(d, f) {
    return f.risk ? 'risk' : d.state === 'delivered' ? 'done' : d.state === 'pending' ? 'waiting' : 'normal';
  }
  function gantt(ds, o, flags) {
    const start = Math.max(0, Math.floor((ds.length ? Math.min(...ds.map(d => d.start)) : o.open) / 30) * 30);
    const close = Math.max(o.close, ...ds.map(d => view.stores.find(s => s.id === d.storeId)?.close || o.close));
    const end = Math.max(start + 1, Math.min(close, Math.max(start + 180, ...ds.map(d => d.start + d.duration + 30))));
    const span = end - start, groups = new Map();
    for (const d of ds.slice().sort((a, b) => a.start - b.start)) {
      const key = groupBy === 'buyer' ? view.stores.find(s => s.id === d.storeId)?.name || '매장' : groupBy === 'category' ? d.item : groupBy === 'assignee' ? d.assignee || '미지정' : d.supplierName;
      if (!groups.has(key)) groups.set(key, []); groups.get(key).push(d);
    }
    const ticks = []; for (let t = Math.ceil(start / 30) * 30; t <= end; t += 30) ticks.push('<span style="left:' + (t - start) / span * 100 + '%">' + D.time(t) + '</span>');
    const rows = [...groups].map(([name, items]) => {
      const ends = [], bars = items.map(d => {
        const offset = (d.start - start) / span * 100, width = d.duration / span * 100;
        const visualEnd = offset + Math.max(width, 21); let lane = ends.findIndex(x => x <= offset);
        if (lane < 0) lane = ends.length; ends[lane] = visualEnd;
        return '<div class="gantt-event ' + phaseClass(d, flags(d)) + '" style="--offset:' + offset + '%;--duration:' + width + ';--bar-width:' + width + '%;top:' + (lane * 62 + 8) + 'px" data-id="' + esc(d.id) + '" data-span="' + span + '">' +
          '<button class="gantt-open" data-action="detail" data-id="' + esc(d.id) + '" title="' + esc(d.item + ' · ' + labelTime(d)) + '"><i class="gantt-fill"></i><strong>' + esc(d.item) + '</strong><small>' + esc(labelTime(d)) + ' · ' + esc(flags(d).risk ? '위험' : statusLabel[d.state]) + '</small></button>' +
          '<label class="bar-select" title="일괄 선택"><input type="checkbox" data-select-id="' + esc(d.id) + '" aria-label="' + esc(d.item + ' 선택') + '" ' + (selectedIds.has(d.id) ? 'checked' : '') + (d.locked || d.state === 'delivered' ? ' disabled' : '') + '></label></div>';
      }).join('');
      return '<div class="gantt-row"><div class="gantt-group"><strong>' + esc(name) + '</strong><small>' + items.length + '건</small></div><div class="gantt-track" style="height:' + Math.max(78, ends.length * 62 + 12) + 'px">' + bars + '</div></div>';
    }).join('');
    return '<div class="gantt-options"><label>묶기 <select id="group-by"><option value="buyer" ' + (groupBy === 'buyer' ? 'selected' : '') + '>발주처별</option><option value="supplier" ' + (groupBy === 'supplier' ? 'selected' : '') + '>납품업체별</option>' +
      '<option value="category" ' + (groupBy === 'category' ? 'selected' : '') + '>품목별</option><option value="assignee" ' + (groupBy === 'assignee' ? 'selected' : '') + '>담당자별</option></select></label>' +
      '<span>막대를 끌어 시간 변경을 제안할 수 있습니다.</span></div>' + (rows ? '<div class="gantt-scroll"><div class="gantt-chart" style="--grid-step:' + 30 / span * 100 + '%"><div class="gantt-axis"><span>구분</span><div>' + ticks.join('') + '</div></div>' + rows + '</div></div>' : '<div class="empty"><strong>표시할 일정이 없습니다</strong>날짜나 필터를 바꿔 확인하세요.</div>');
  }
  function calendarView(all) {
    const monthly = viewMode === 'month', first = monthly ? mondayOf(date.slice(0, 7) + '-01') : mondayOf(date);
    const days = Array.from({ length: monthly ? 42 : 7 }, (_, i) => D.addDays(first, i));
    return '<div class="calendar-grid ' + (monthly ? 'monthly' : 'weekly') + '">' + days.map(day => {
      const daily = all.filter(d => d.date === day), flags = flagsFor(daily);
      const ds = daily.filter(d => !issueFilter || flags(d)[issueFilter]);
      return '<div class="calendar-day ' + (day.slice(0, 7) !== date.slice(0, 7) && monthly ? 'outside' : '') + '" data-drop-date="' + day + '">' +
        '<button class="calendar-date" data-action="open-day" data-date="' + day + '">' + esc(fmtDate(day, { weekday: 'short' })) + ' ' + Number(day.slice(-2)) + '</button>' +
        ds.map(d => '<button class="calendar-item ' + phaseClass(d, flags(d)) + '" draggable="' + (!d.locked && d.state !== 'delivered') + '" data-drag-id="' + esc(d.id) + '" data-action="detail" data-id="' + esc(d.id) + '"><small>' + D.time(d.start) + (storeId === '*' ? ' · ' + esc(view.stores.find(s => s.id === d.storeId)?.name) : '') + '</small><strong>' + esc(d.item) + '</strong></button>').join('') + '</div>';
    }).join('') + '</div>';
  }
  function resourceView(ds, o) {
    const t = Math.max(o.open, Math.min(o.close - 1, spaceTime));
    const other = view.busy.filter(b => b.storeId === o.id && b.date === date && b.start <= t && b.start + b.duration > t);
    const zones = o.resources.map((r, i) => {
      const active = ds.filter(d => d.start <= t && d.start + d.duration > t && d.req[r.id]);
      const used = active.concat(other).reduce((n, d) => n + (d.req[r.id] || 0), 0);
      const x = r.x ?? (40 + (i % 3) * 15), y = r.y ?? (25 + (i % 3) * 23);
      return '<button class="floor-zone ' + (used > r.capacity ? 'over' : used ? 'occupied' : '') +
        '" data-action="zone" data-id="' + esc(r.id) + '" style="left:' + x + '%;top:' + y + '%"><strong>' + esc(r.name) +
        '</strong><small>' + used + ' / ' + r.capacity + ' 사용</small></button>';
    }).join('');
    return '<div class="range-control"><label for="space-range">기준 시간</label><input id="space-range" type="range" min="' + o.open + '" max="' + (o.close - 1) + '" step="1" value="' + t + '"><b id="space-label">' + D.time(t) + '</b></div>' +
      '<div id="resource-grid" class="floor-wrap"><div class="floorplan"><div class="floor-gate">입고 출입구</div>' + zones + '</div></div>' +
      '<div class="floor-caption"><p class="hint">설정된 자원의 위치와 사용 상태입니다.</p>' +
      (view.user.role === 'owner' ? button('배치도 편집', 'layout-edit', 'small', 'settings') : '') + '</div>';
  }
  function zoneModal(id) {
    const o = selectedStore(), r = o.resources.find(x => x.id === id), t = Math.max(o.open, Math.min(o.close - 1, spaceTime));
    if (!r) return;
    const ds = dayDeliveries().filter(d => d.start <= t && d.start + d.duration > t && d.req[id]);
    modal(r.name, '<p class="hint">' + D.time(t) + ' 기준 · 수용량 ' + r.capacity + '</p><div class="delivery-list">' +
      (ds.length ? ds.map(d => row(d, o)).join('') : '<p>표시할 납품이 없습니다.</p>') + '</div>');
  }
  function layoutModal() {
    const o = structuredClone(view.org), zones = o.resources.map((r, i) => {
      r.x ??= 40 + (i % 3) * 15; r.y ??= 25 + (i % 3) * 23;
      return '<button type="button" class="floor-zone layout-zone" data-index="' + i + '" style="left:' + r.x + '%;top:' + r.y + '%">' + esc(r.name) + '</button>';
    }).join('');
    modal('자원 배치도 편집', '<p class="hint">자원을 끌어 이동하거나 아래 좌표를 입력하세요.</p><div class="floor-wrap"><div class="floorplan" id="layout-floor"><div class="floor-gate">입고 출입구</div>' +
      zones + '</div></div><form data-form="layout"><div class="stack">' +
      o.resources.map((r, i) => '<div class="req-fields"><strong>' + esc(r.name) + '</strong><label>가로<input type="number" min="12" max="88" required data-x="' + i +
        '" value="' + r.x + '"></label><label>세로<input type="number" min="15" max="85" required data-y="' + i + '" value="' + r.y + '"></label></div>').join('') +
      '</div><div class="form-actions"><button class="button primary" type="submit">배치도 저장</button></div></form>');
    $('#dialog-body form')._layout = o;
  }
  function row(d, o, problems = {}) {
    const cat = category(d, o);
    return '<button class="delivery-row" data-action="detail" data-id="' + esc(d.id) + '"><span class="type-mark tone-' + tone(d, o) + '">' + esc((cat?.name || '기타').slice(0, 2)) +
      '</span><span class="row-copy"><strong>' + esc(d.item) + '</strong><small>' + esc(labelTime(d)) + ' · ' + esc(d.supplierName) + '</small></span>' + (problems[d.id] ? status(d, true) : '') + '</button>';
  }
  function schedule() {
    const o = selectedStore();
    const actions = button(isSupplier() ? '납품 요청' : '납품 추가', 'add', 'primary', 'plus', !o ? 'disabled' : '') +
      (!isSupplier() && o ? button('자동 배치', 'auto', '', 'spark') : '');
    let html = head(isSupplier() ? '납품 일정' : '매장 입고 일정', '', actions);
    if (!o) return html + '<section class="panel empty"><strong>연결된 매장이 없어요</strong>매장에서 받은 초대 코드로 먼저 연결해 주세요.' + button('매장 연결', 'connect', 'primary', 'link') + '</section>';
    const all = boardDeliveries(), [first, last] = scopeRange(), scoped = all.filter(d => d.date >= first && d.date <= last);
    const flags = flagsFor(scoped), filtered = scoped.filter(d => !issueFilter || flags(d)[issueFilter]);
    const day = filtered.filter(d => d.date === date);
    html += storePicker() + boardSummary(all) + '<section class="panel schedule-workspace"><div class="schedule-title"><h2>일정 보드</h2>' +
      (issueFilter ? '<button class="filter-clear" data-action="clear-filter">필터 해제 ' + icon('close') + '</button>' : '') + '</div>' + boardToolbar();
    if (selectedIds.size) html += '<div class="bulk-bar"><b>' + selectedIds.size + '건 선택</b>' + button('일괄 변경', 'bulk', 'small', 'refresh') + button('선택 해제', 'clear-selection', 'small') + '</div>';
    html += viewMode === 'space' ? resourceView(day, o) : viewMode === 'week' || viewMode === 'month' ? calendarView(all) :
      viewMode === 'list' ? boardList(filtered, flags) : gantt(day, o, flags);
    html += '</section>';
    return html;
  }
  function boardList(ds, flags) {
    if (!ds.length) return '<div class="empty"><strong>표시할 일정이 없습니다</strong>날짜나 필터를 바꿔 확인하세요.</div>';
    return '<div class="table-wrap"><table class="board-table"><thead><tr><th>선택</th><th>납품일</th><th>시간</th><th>품목</th>' + (storeId === '*' ? '<th>매장</th>' : '') + '<th>거래처</th><th>담당자</th><th>상태</th></tr></thead><tbody>' +
      ds.slice().sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start).map(d => '<tr><td><input type="checkbox" data-select-id="' + esc(d.id) + '" aria-label="' + esc(d.item + ' 선택') + '" ' + (selectedIds.has(d.id) ? 'checked' : '') + (d.locked || d.state === 'delivered' ? ' disabled' : '') + '></td>' +
        '<td>' + esc(d.date) + '</td><td>' + esc(labelTime(d)) + '</td><td><button data-action="detail" data-id="' + esc(d.id) + '">' + esc(d.item) + '</button></td>' +
        (storeId === '*' ? '<td>' + esc(view.stores.find(s => s.id === d.storeId)?.name) + '</td>' : '') + '<td>' + esc(d.supplierName) + '</td><td>' + esc(d.assignee || '미지정') + '</td>' +
        '<td><span class="state-pill ' + phaseClass(d, flags(d)) + '">' + (flags(d).risk ? '지연 위험' : statusLabel[d.state]) + '</span></td></tr>').join('') + '</tbody></table></div>';
  }
  function listPage() {
    const o = selectedStore(), ds = view.deliveries.filter(d => d.state !== 'cancelled').sort((a, b) => b.date.localeCompare(a.date) || a.start - b.start);
    const actions = button(isSupplier() ? '납품 요청' : '납품 추가', 'add', 'primary', 'plus') +
      (!isSupplier() ? button('엑셀 가져오기', 'import', '', 'file') : '');
    return head(isSupplier() ? '납품 요청' : '납품 목록', '날짜별 요청과 확정 상태를 확인하세요.', actions) +
      '<section class="panel content-panel"><div class="toolbar"><input id="list-search" placeholder="품목 또는 거래처 검색" aria-label="납품 검색">' +
      '<div class="actions">' + button('CSV 내보내기', 'export', 'small', 'download') + (!isSupplier() ? button('양식 받기', 'template', 'small', 'file') : '') + '</div></div>' +
      '<div id="list-table">' + deliveryTable(ds, o) + '</div></section><input type="file" id="import-file" accept=".csv,.xlsx" hidden>';
  }
  function deliveryTable(ds) {
    if (!ds.length) return '<div class="empty"><strong>표시할 납품이 없어요</strong>새 납품을 추가해 주세요.</div>';
    return '<div class="table-wrap"><table><thead><tr><th>날짜</th><th>시간</th><th>품목</th><th>거래처</th><th>상태</th></tr></thead><tbody>' +
      ds.map(d => '<tr><td>' + esc(d.date) + '</td><td>' + esc(labelTime(d)) + '</td><td><button data-action="detail" data-id="' + esc(d.id) + '">' + esc(d.item) + '</button></td><td>' + esc(d.supplierName) + '</td><td>' + status(d) + '</td></tr>').join('') +
      '</tbody></table></div>';
  }
  function closeInspector() {
    inspectorId = ''; $('#inspector').hidden = true; $('#inspector-backdrop').hidden = true;
    document.body.classList.remove('inspector-open');
    if (inspectorTrigger?.isConnected) inspectorTrigger.focus(); else $('#main').focus();
    inspectorTrigger = null;
  }
  const slotLabel = s => s ? s.date + ' ' + D.time(s.start) : '';
  const displayAt = s => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(s));
  function detail(id, refreshOnly = false) {
    const d = view.deliveries.find(x => x.id === id);
    if (!d) throw new Error('일정을 찾을 수 없습니다.');
    const o = view.stores.find(x => x.id === d.storeId), c = category(d, o), live = !['cancelled', 'delivered'].includes(d.state);
    const mayRespond = d.state === 'pending' && (d.pendingBy !== ownSide() || (!d.supplierId && !isSupplier()));
    const fields = [['매장', o?.name], ['거래처', d.supplierName], ['담당자', d.assignee || '미지정'], ['품목 유형', c?.name], ['가능 시간', D.time(d.windowStart) + '–' + D.time(d.windowEnd)],
      ['제안 일정', d.date + ' ' + labelTime(d)], ['작업 시간', d.duration + '분'], ['필요 자원', o?.resources.filter(r => d.req[r.id]).map(r => r.name + ' ' + d.req[r.id]).join(', ')],
      ['포장 수량', Number(d.quantity || 1).toLocaleString('ko-KR') + '개'], ['거래 금액', Number(d.amount).toLocaleString('ko-KR') + '원']];
    if (d.confirmedStart != null && (d.confirmedStart !== d.start || (d.confirmedDate || d.date) !== d.date)) fields.push(['기존 확정', slotLabel(D.confirmedSlot(d))]);
    if (d.dependsOn) fields.push(['선행 일정', view.deliveries.find(x => x.id === d.dependsOn)?.item || '연결된 일정']);
    let html = '<div class="actions">' + status(d) + '<span class="hint">' + esc(d.date) + '</span></div><div class="detail-grid">' +
      fields.map(([k, v]) => '<div><small>' + esc(k) + '</small><b>' + esc(v) + '</b></div>').join('') + '</div>';
    if (d.notes) html += '<p class="notice">' + esc(d.notes) + '</p>';
    if (mayRespond && !d.supplierId) html += '<p class="notice">전화 등으로 거래처에 확인한 뒤 확정해 주세요.</p>';
    else if (d.state === 'pending') html += '<p class="hint">' + (d.pendingBy === ownSide() ? '상대방의 확인을 기다리고 있어요.' : '상대방이 시간을 제안했어요.') + '</p>';
    html += '<div class="form-actions">';
    if (mayRespond) html += button('반려', 'reject', 'small', '', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"') +
      button(d.supplierId ? '승인' : '확인 후 확정', 'accept', 'primary', 'check', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"');
    if (!d.locked && d.state === 'pending' && d.confirmedStart == null && d.pendingBy === ownSide())
      html += button('제안 수정', 'edit', 'small', 'settings', 'data-id="' + esc(id) + '"');
    if (live && !d.locked) html += button(mayRespond ? '역제안' : '일정 변경 제안', 'propose', '', 'clock', 'data-id="' + esc(id) + '"');
    if (live && !isSupplier()) {
      html += button(d.locked ? '고정 해제' : '시간 고정', 'lock', 'small', 'lock', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"');
      if (d.state === 'confirmed') html += button('입고 완료', 'complete', 'small', 'check', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"');
      html += button('취소', 'cancel', 'small danger', '', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"');
    }
    html += '</div><p id="inspector-error" class="form-error" role="alert" hidden></p>';
    html += '<section class="inspector-section"><h3>변경 이력</h3><div class="history-list">' +
      ((d.history || []).length ? d.history.slice().reverse().map(h => '<div class="history-entry"><i></i><div><strong>' + esc(h.action) + '</strong><small>' + esc(h.actor) + ' · ' + esc(displayAt(h.at)) + '</small>' +
        (h.from || h.to ? '<p>' + esc(h.from ? slotLabel(h.from) + ' → ' : '') + esc(slotLabel(h.to)) + '</p>' : '') + (h.reason ? '<p>' + esc(h.reason) + '</p>' : '') + '</div></div>').join('') : '<p class="hint">기록된 변경 이력이 없습니다.</p>') + '</div></section>';
    html += '<section class="inspector-section"><h3>건별 댓글</h3><div class="comment-list">' +
      ((d.comments || []).length ? d.comments.map(c => '<div class="comment"><strong>' + esc(c.actor) + '</strong><small>' + esc(displayAt(c.at)) + '</small><p>' + esc(c.text) + '</p></div>').join('') : '<p class="hint">아직 댓글이 없습니다.</p>') + '</div>' +
      '<form data-form="comment" data-id="' + esc(id) + '" class="comment-form"><label class="field">댓글 작성<textarea name="text" maxlength="2000" rows="3" required placeholder="이 일정에 관한 내용을 남겨 주세요"></textarea></label><button class="button primary" type="submit">댓글 등록</button></form></section>';
    $('#inspector-title').textContent = d.item; $('#inspector-body').innerHTML = html;
    if (!refreshOnly) {
      if (!inspectorId) inspectorTrigger = document.activeElement;
      inspectorId = id; $('#inspector').hidden = false; $('#inspector-backdrop').hidden = false;
      document.body.classList.add('inspector-open'); $('#inspector').querySelector('[data-action="close-inspector"]').focus();
    }
  }
  function propose(id, forced, forcedDate) {
    const d = view.deliveries.find(x => x.id === id);
    if (!d) return;
    const targetDate = forcedDate || d.date, downstream = (view.deliveries || []).filter(x => x.dependsOn === d.id && x.state !== 'cancelled');
    modal(d.state === 'pending' && d.pendingBy !== ownSide() ? '일정 역제안' : '입고 일정 변경 제안', '<form data-form="propose" data-id="' + esc(id) + '" data-revision="' + d.revision + '"><div class="stack"><p>' + esc(d.item) + '의 변경을 제안합니다.</p>' +
      '<label class="field">납품일<input required type="date" name="date" value="' + esc(targetDate) + '"></label>' +
      '<label class="field">시작 시간<input required type="time" name="start" value="' + D.time(forced ?? d.start) + '"><small>가능 범위 ' + D.time(d.windowStart) + '–' + D.time(d.windowEnd) + ' · 작업 ' + d.duration + '분</small></label>' +
      '<label class="field">변경 사유<textarea name="reason" maxlength="500" rows="3" required placeholder="예) 자재 수급 지연"></textarea></label>' +
      (downstream.length ? '<p class="notice">후속 일정 ' + downstream.length + '건이 연결되어 있습니다. 변경 시 후속 일정의 순서를 확인해야 합니다.</p>' : '') +
      '<p class="hint">연결된 상대방이 수락하면 확정됩니다.</p></div><div class="form-actions"><button class="button primary" type="submit">시간 제안</button></div></form>');
  }
  function bulkModal() {
    const ds = view.deliveries.filter(d => selectedIds.has(d.id));
    if (!ds.length) return;
    modal('일괄 변경 제안', '<form data-form="bulk"><div class="stack"><p>선택한 일정 ' + ds.length + '건의 납품일을 함께 이동합니다.</p>' +
      '<label class="field">이동 일수<input type="number" name="days" min="-30" max="30" value="1" required><small>앞당기려면 음수를 입력하세요.</small></label>' +
      '<label class="field">변경 사유<textarea name="reason" maxlength="500" required rows="3"></textarea></label>' +
      '<p class="hint">상대방 승인 후 확정됩니다. 휴무일과 고정 일정은 변경할 수 없습니다.</p></div><div class="form-actions"><button class="button primary" type="submit">일괄 제안</button></div></form>');
  }
  function addForm() {
    if (!view.stores.length) return connectModal();
    const o = selectedStore(), supplier = isSupplier(), start = o.open, end = Math.min(o.close, start + 90);
    const stores = supplier ? '<label class="field full">납품 매장<select name="storeId" id="form-store">' + view.stores.map(s => '<option value="' + esc(s.id) + '" ' + (s.id === o.id ? 'selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></label>' : '';
    const vendor = supplier ? '' : '<label class="field full">거래처 유형<select name="supplierId" id="vendor-select"><option value="">직접 입력</option>' +
      view.suppliers.map(s => '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>').join('') + '</select></label>' +
      '<label class="field full" id="vendor-name-field">거래처 이름<input name="supplierName" maxlength="60" placeholder="예) 우유 공급사" required></label>';
    modal(supplier ? '납품 요청' : '납품 추가', '<form data-form="add"><div class="form-grid">' + stores + vendor +
      '<label class="field full">품목<input name="item" maxlength="80" placeholder="예) 우유 정기 납품" required></label>' +
      '<label class="field">품목 유형<select name="categoryId" id="form-category"></select></label>' +
      '<label class="field">납품일<input type="date" name="date" value="' + date + '" required></label>' +
      '<label class="field">담당자<input name="assignee" maxlength="50" placeholder="담당자 이름"></label>' +
      '<label class="field">선행 일정<select name="dependsOn" id="form-dependency"><option value="">없음</option></select></label>' +
      '<label class="field">가능 시작<input type="time" name="windowStart" value="' + D.time(start) + '" required></label>' +
      '<label class="field">가능 종료<input type="time" name="windowEnd" value="' + D.time(end) + '" required></label>' +
      '<label class="field">검수 시간(분)<input name="duration" type="number" min="5" max="240" value="' + (o.categories[0]?.duration || 20) + '" required></label>' +
      '<label class="field">제안 시작<input type="time" name="start" value="' + D.time(start) + '" required></label>' +
      '<label class="field full">포장 수량<input name="quantity" type="number" min="1" max="100000" value="1" required><small>박스나 묶음 등 매장에서 정한 포장 단위의 개수입니다.</small></label>' +
      '<label class="field full">거래 금액(원)<input type="number" name="amount" min="0" max="1000000000" value="0"></label>' +
      '<label class="field full">메모<textarea name="notes" maxlength="500" rows="2"></textarea></label></div>' +
      '<div class="form-actions"><button type="submit" class="button primary">제안 등록</button></div></form>');
    updateCategories(o.id);
  }
  function updateCategories(id) {
    const o = view.stores.find(x => x.id === id), select = $('#form-category');
    if (!o || !select) return;
    select.innerHTML = o.categories.map(c => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join('');
    select.dataset.store = id;
    const dep = $('#form-dependency');
    if (dep) dep.innerHTML = '<option value="">없음</option>' + view.deliveries.filter(d => d.storeId === id && d.state !== 'cancelled' && d.id !== dep.form.dataset.id)
      .map(d => '<option value="' + esc(d.id) + '">' + esc(d.date + ' · ' + d.item) + '</option>').join('');
  }
  function editForm(id) {
    const d = view.deliveries.find(x => x.id === id);
    if (!d) return;
    addForm();
    const f = $('#dialog-body form');
    f.dataset.form = 'edit'; f.dataset.id = d.id; f.dataset.revision = d.revision;
    if (f.elements.storeId) f.elements.storeId.value = d.storeId;
    updateCategories(d.storeId);
    for (const name of ['supplierId', 'supplierName', 'storeId']) {
      const field = f.elements[name];
      if (field) { field.required = false; field.closest('label').hidden = true; }
    }
    f.elements.item.value = d.item; f.elements.categoryId.value = d.categoryId;
    f.elements.date.value = d.date; f.elements.date.readOnly = true;
    f.elements.windowStart.value = D.time(d.windowStart); f.elements.windowEnd.value = D.time(d.windowEnd);
    f.elements.duration.value = d.duration; f.elements.start.value = D.time(d.start);
    f.elements.quantity.value = d.quantity || 1; f.elements.amount.value = d.amount; f.elements.notes.value = d.notes || '';
    f.elements.assignee.value = d.assignee || ''; f.elements.dependsOn.value = d.dependsOn || '';
    $('#dialog-title').textContent = '납품 제안 수정';
    f.querySelector('[type=submit]').textContent = '수정 저장';
  }
  async function autoModal() {
    const p = await request('POST', '/api/plan', { date }), ds = dayDeliveries();
    const list = p.changes.map(c => {
      const d = ds.find(x => x.id === c.id);
      return '<div class="delivery-row"><span class="row-copy"><strong>' + esc(d?.item) + '</strong><small>' + D.time(c.from) + ' → ' + D.time(c.to) + '</small></span>' + icon('clock') + '</div>';
    }).join('');
    const notes = (p.unplaced.length ? '<p class="notice">배치할 수 없는 일정 ' + p.unplaced.length + '건은 기존 시간을 유지합니다.</p>' : '') +
      (p.fixedIssues.length ? '<p class="notice">고정 일정 사이에 자원 겹침이 있습니다. 직접 확인해 주세요.</p>' : '');
    modal('자동 배치안', '<div class="stack"><p>가능 시간과 자원 수용량을 기준으로 조정합니다.</p><div>' + (list || '<p class="hint">시간 변경 제안이 없습니다.</p>') + '</div>' + notes +
      '<p class="hint">변경안은 상대방의 수락 후 확정됩니다. 미배치 일정은 직접 조정해야 합니다.</p></div>' +
      '<div class="form-actions">' + button('닫기', 'close', 'small') + button('변경 제안 적용', 'apply-plan', 'primary', 'check', p.changes.length ? '' : 'disabled') + '</div>');
    $('#dialog-body [data-action="apply-plan"]')._changes = p.changes;
  }
  function settingsPage() {
    if (view.user.role !== 'owner') return head('매장 설정', '관리자 계정에서 변경할 수 있습니다.');
    if (!settingsDraft) settingsDraft = structuredClone(view.org);
    const o = settingsDraft;
    const resources = o.resources.map((r, i) => '<div class="editor-row"><input aria-label="자원 이름 ' + (i + 1) + '" data-r-name="' + i + '" value="' + esc(r.name) +
      '" maxlength="40" required><input class="number" aria-label="수용량 ' + (i + 1) + '" type="number" min="1" max="20" data-r-cap="' + i + '" value="' + r.capacity + '" required>' +
      '<button type="button" class="icon-button" data-action="remove-resource" data-index="' + i + '" aria-label="자원 삭제">' + icon('close') + '</button></div>').join('');
    const cats = o.categories.map((c, i) => '<div class="category-editor"><div class="editor-row"><input aria-label="품목 유형 이름 ' + (i + 1) + '" data-c-name="' + i +
      '" value="' + esc(c.name) + '" maxlength="40" required><input class="number" aria-label="기본 작업 시간 ' + (i + 1) + '" type="number" min="5" max="240" data-c-duration="' + i +
      '" value="' + c.duration + '" required><button type="button" class="icon-button" data-action="remove-category" data-index="' + i + '" aria-label="품목 유형 삭제">' + icon('close') + '</button></div>' +
      '<div class="req-fields">' + o.resources.map(r => '<label>' + esc(r.name) + '<input type="number" min="0" max="' + r.capacity + '" data-req-cat="' + i +
        '" data-req-id="' + esc(r.id) + '" value="' + (c.req[r.id] || 0) + '" aria-label="' + esc(c.name + ' ' + r.name + ' 필요량') + '"></label>').join('') + '</div></div>').join('');
    return head('매장 설정', '수령 시간과 품목별 필요 자원을 설정하세요.') +
      '<form id="settings-form" data-form="settings" class="panel content-panel"><section class="settings-section"><h2>매장 정보</h2><div class="form-grid">' +
      '<label class="field full">매장 이름<input name="name" maxlength="60" required value="' + esc(o.name) + '"></label>' +
      '<label class="field">수령 시작<input type="time" name="open" required value="' + D.time(o.open) + '"></label>' +
      '<label class="field">수령 종료<input type="time" name="close" required value="' + D.time(o.close) + '"></label>' +
      '<fieldset class="closed-days full"><legend>정기 휴무 요일</legend>' + ['일', '월', '화', '수', '목', '금', '토'].map((day, i) =>
        '<label><input type="checkbox" data-closed-day="' + i + '" ' + ((o.closedWeekdays || []).includes(i) ? 'checked' : '') + '> ' + day + '</label>').join('') + '</fieldset>' +
      '<label class="field full">공휴일·임시 휴무일<textarea name="closedDates" rows="2" placeholder="2026-12-25, 2027-01-01">' + esc((o.closedDates || []).join(', ')) + '</textarea><small>날짜를 쉼표나 줄바꿈으로 구분하세요.</small></label></div></section>' +
      '<section class="settings-section"><div class="toolbar"><h2>검수 자원</h2><button type="button" class="button small" data-action="add-resource">' + icon('plus') + '자원 추가</button></div>' +
      '<p class="hint">자원 이름과 동시 수용량을 입력하세요.</p>' + resources + '</section>' +
      '<section class="settings-section"><div class="toolbar"><h2>품목 유형</h2><button type="button" class="button small" data-action="add-category">' + icon('plus') + '유형 추가</button></div>' +
      '<p class="hint">각 유형의 기본 검수 시간과 자원별 필요량을 설정하세요. 0은 사용하지 않음을 뜻합니다.</p>' + cats + '</section>' +
      '<div class="form-actions"><button class="button primary" type="submit">설정 저장</button></div></form>';
  }
  function captureSettings() {
    const f = $('#settings-form');
    if (!f || !settingsDraft) return;
    const fd = new FormData(f), o = settingsDraft;
    o.name = fd.get('name'); o.open = D.minute(fd.get('open')); o.close = D.minute(fd.get('close'));
    o.closedWeekdays = [...f.querySelectorAll('[data-closed-day]:checked')].map(x => Number(x.dataset.closedDay));
    o.closedDates = String(fd.get('closedDates') || '').split(/[\s,]+/).filter(Boolean);
    o.resources.forEach((r, i) => {
      r.name = f.querySelector('[data-r-name="' + i + '"]').value;
      r.capacity = Number(f.querySelector('[data-r-cap="' + i + '"]').value);
    });
    o.categories.forEach((c, i) => {
      c.name = f.querySelector('[data-c-name="' + i + '"]').value;
      c.duration = Number(f.querySelector('[data-c-duration="' + i + '"]').value);
      c.req = {};
      f.querySelectorAll('[data-req-cat="' + i + '"]').forEach(el => { if (+el.value) c.req[el.dataset.reqId] = +el.value; });
    });
  }
  function connectionsPage() {
    const supplier = isSupplier(), owner = view.user.role === 'owner';
    const list = supplier ? view.stores : view.suppliers;
    return head(supplier ? '연결 매장' : '거래처 연결', supplier ? '매장에서 받은 초대 코드로 거래 관계를 연결하세요.' : '납품업체를 초대하고 매장 직원을 초대하세요.',
      supplier ? button('매장 연결', 'connect', 'primary', 'link') : owner ? button('업체 초대', 'invite-supplier', 'primary', 'plus') + button('직원 초대', 'invite-staff', '', 'users') : '') +
      '<section class="panel content-panel"><h2 class="section-title">' + (supplier ? '연결된 매장' : '연결된 납품업체') + '</h2><div class="delivery-list">' +
      (list.length ? list.map(o => '<div class="delivery-row"><span class="type-mark tone-1">' + icon(supplier ? 'store' : 'truck') +
        '</span><span class="row-copy"><strong>' + esc(o.name) + '</strong><small>연결됨</small></span></div>').join('') :
        '<div class="empty"><strong>아직 연결된 거래처가 없어요</strong>초대 코드로 연결을 시작하세요.</div>') + '</div></section>';
  }
  function connectModal() {
    modal('매장 연결', '<form data-form="connect"><label class="field">매장 초대 코드<input name="code" required maxlength="64" autocomplete="off" placeholder="초대 코드 입력"></label>' +
      '<div class="form-actions"><button class="button primary" type="submit">연결하기</button></div></form>');
  }
  async function inviteModal(kind) {
    const r = await request('POST', '/api/invites', { kind });
    modal(kind === 'staff' ? '직원 초대 코드' : '납품업체 초대 코드', '<div class="stack"><p>이 코드를 초대할 사람에게 전달하세요. 7일 동안 한 번 사용할 수 있습니다.</p>' +
      '<div class="code-box" id="invite-code">' + esc(r.code) + '</div><p class="hint">' +
      (kind === 'staff' ? '직원은 가입 화면에서 이 코드를 입력합니다.' : '업체는 가입 후 연결 매장에서 이 코드를 입력합니다.') + '</p></div>' +
      '<div class="form-actions">' + button('코드 복사', 'copy-code', 'primary', 'link') + '</div>');
  }
  function integrationPage() {
    return head('시스템 연동', '납품업체 시스템에서 요청을 등록할 수 있는 API 키를 관리합니다.') +
      '<section class="panel content-panel stack"><h2 class="section-title">연동 API</h2><p>연결된 매장에 납품 요청을 전송하고 업체의 요청 목록을 조회할 수 있습니다.</p>' +
      '<div class="code-box">POST /api/integration/deliveries<br>GET /api/integration/deliveries</div>' +
      '<p class="hint">키는 생성할 때 한 번만 표시됩니다. 실제 업체 시스템의 필드 연결과 운영 계약은 별도 설정이 필요합니다.</p>' +
      '<div class="actions">' + button('API 키 관리', 'keys', 'primary', 'lock') + '</div></section>';
  }
  async function keysModal() {
    if (mode === 'demo') {
      modal('API 키 관리', '<p>체험 모드에서는 키를 발급하지 않습니다. 실제 운영 서버에 납품업체 계정으로 로그인해 주세요.</p>' +
        '<div class="form-actions">' + button('실제 운영 로그인', 'auth', 'primary', 'lock') + '</div>');
      return;
    }
    const r = await request('GET', '/api/keys');
    modal('API 키 관리', '<div class="stack"><p class="hint">키를 생성하면 전체 값이 한 번만 표시됩니다.</p>' +
      (r.keys.length ? r.keys.map(k => '<div class="delivery-row"><span class="row-copy"><strong>•••• ' + esc(k.suffix) + '</strong><small>' +
        esc(new Date(k.created).toLocaleDateString('ko-KR')) + '</small></span><button class="button small danger" data-action="revoke-key" data-suffix="' +
        esc(k.suffix) + '">폐기</button></div>').join('') : '<p>발급된 키가 없습니다.</p>') + '</div>' +
      '<div class="form-actions">' + button('새 키 발급', 'new-key', 'primary', 'plus') + '</div>');
  }
  function commissionPage() {
    let rate = 1.5;
    try { rate = Number(localStorage.getItem('brewslot-rate') ?? 1.5); } catch {}
    const month = date.slice(0, 7), ds = view.deliveries.filter(d => d.date.startsWith(month) && d.state === 'delivered' && d.supplierId);
    const volume = ds.reduce((a, d) => a + Number(d.amount || 0), 0);
    return head('제휴 분석', '연결된 거래처의 입고 완료 금액으로 수수료를 가정해 봅니다.') +
      '<section class="panel content-panel stack"><div class="form-grid"><label class="field">분석 월<input id="commission-month" type="month" value="' + month + '"></label>' +
      '<label class="field">가정 수수료율(%)<input id="commission-rate" type="number" min="0" max="10" step="0.1" value="' + rate + '"></label></div>' +
      '<div id="commission-result" class="detail-grid">' + [['연결 완료 거래', ds.length + '건'], ['거래 금액', volume.toLocaleString('ko-KR') + '원'],
        ['가정 수수료', Math.round(volume * rate / 100).toLocaleString('ko-KR') + '원']].map(([k, v]) => '<div><small>' + k + '</small><b>' + v + '</b></div>').join('') + '</div>' +
      '<p class="notice">계약·정산이 체결된 금액은 아닙니다. 취소와 미연결 거래는 제외하며, 실제 수익에는 계약 조건과 운영비가 반영됩니다.</p></section>';
  }
  function authModal(type = 'login') {
    const server = apiBase === null ? '<p class="notice">실제 운영에는 브루슬롯 API 서버가 필요합니다.</p>' +
      button('서버 주소 연결', 'server', 'primary', 'link') : '<p class="hint">연결 서버 ' + esc(apiBase || location.origin) + '</p>';
    const register = type === 'register';
    modal(register ? '운영 계정 만들기' : '운영 계정 로그인', '<div class="stack"><div class="segmented"><button data-action="auth-tab" data-type="login" class="' +
      (!register ? 'active' : '') + '">로그인</button><button data-action="auth-tab" data-type="register" class="' + (register ? 'active' : '') + '">회원가입</button></div>' +
      server + '<form data-form="auth" data-type="' + type + '"><div class="form-grid">' +
      (register ? '<label class="field full">가입 유형<select name="role" id="register-role"><option value="owner">매장 관리자</option><option value="supplier">납품업체</option><option value="staff">초대받은 직원</option></select></label>' +
      '<label class="field full">이름<input name="name" required maxlength="50" autocomplete="name"></label>' +
      '<label class="field full" id="org-field">매장 또는 업체 이름<input name="orgName" required maxlength="60"></label>' +
      '<label class="field full" id="staff-field" hidden>직원 초대 코드<input name="inviteCode" maxlength="64"></label>' : '') +
      '<label class="field full">이메일<input name="email" type="email" required autocomplete="email"></label>' +
      '<label class="field full">비밀번호<input name="password" type="password" minlength="10" maxlength="128" required autocomplete="' +
      (register ? 'new-password' : 'current-password') + '"></label></div><div class="form-actions"><button class="button primary" type="submit" ' +
      (apiBase === null ? 'disabled' : '') + '>' + (register ? '가입하기' : '로그인') + '</button></div></form>' +
      (apiBase !== null ? button('서버 주소 변경', 'server', 'small', 'link') : '') + '</div>');
  }
  function serverModal() {
    modal('운영 서버 연결', '<form data-form="server"><div class="stack"><p>브루슬롯 API 서버의 HTTPS 주소를 입력하세요.</p>' +
      '<label class="field">서버 주소<input name="url" type="url" required placeholder="https://api.example.com" value="' + esc(apiBase || '') + '"></label>' +
      '<p class="hint">GitHub Pages에서 공유 운영하려면 서버에 이 사이트의 주소를 허용해야 합니다.</p></div>' +
      '<div class="form-actions"><button class="button primary" type="submit">주소 저장</button></div></form>');
  }
  function accountModal() {
    modal('계정 및 이용 안내', '<div class="stack"><p><strong>' + esc(view.org.name) + '</strong></p><p class="hint">' +
      (mode === 'demo' ? '체험 데이터는 이 브라우저에 저장됩니다.' : '운영 계정 ' + esc(view.user.email)) + '</p>' +
      '<div class="actions">' + (mode === 'demo' ? button('실제 운영 로그인', 'auth', 'primary', 'lock') + button('체험 초기화', 'reset-demo', '', 'refresh')
        : button('체험 모드로 이동', 'logout', '', 'refresh')) + button('사용 안내', 'help', '', 'help') + button('앱 설치', 'install', '', 'download') + '</div></div>');
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
  window.addEventListener('appinstalled', () => { installPrompt = null; toast('브루슬롯 앱이 설치됐습니다.'); });
  async function installApp() {
    if (installPrompt) { const p = installPrompt; installPrompt = null; await p.prompt(); await p.userChoice; return; }
    modal('브루슬롯 앱 설치', '<div class="stack"><p>지원되는 브라우저의 메뉴에서 앱 설치 또는 홈 화면에 추가를 선택하세요.</p>' +
      '<p class="hint">iPhone·iPad에서는 Safari의 공유 메뉴에서 홈 화면에 추가를 선택하세요. 체험 화면은 첫 방문 후 오프라인으로 열 수 있습니다. 운영 계정은 서버 연결이 필요합니다.</p></div>');
  }
  function helpModal() {
    modal('브루슬롯 사용 안내', '<div class="stack"><p><strong>매장</strong>에서 납품 가능 시간과 검수 자원을 입력하고 일정을 제안하세요.</p>' +
      '<p><strong>납품업체</strong>는 연결된 매장의 제안을 확인하거나 시간을 다시 제안할 수 있어요.</p>' +
      '<p>일정을 끌거나 자동 배치안을 확인한 뒤 상대방의 수락을 받으세요. 직접 입력한 거래처는 외부 확인 후 확정합니다.</p>' +
      '<p class="hint">공간 화면은 설정한 자원의 사용 상태를 나타냅니다. 제휴 분석은 입력한 거래 금액을 바탕으로 한 가정입니다.</p></div>');
  }
  function render() {
    if (!view) return;
    for (const id of selectedIds) if (!view.deliveries.some(d => d.id === id && !d.locked && !['delivered', 'cancelled'].includes(d.state))) selectedIds.delete(id);
    header();
    const pages = { schedule, list: listPage, settings: settingsPage, connections: connectionsPage, integration: integrationPage, commission: commissionPage };
    $('#main').innerHTML = (pages[page] || schedule)();
    if (inspectorId) {
      if (view.deliveries.some(d => d.id === inspectorId)) detail(inspectorId, true);
      else closeInspector();
    }
    document.title = '브루슬롯 | ' + ({ schedule: '입고 일정', list: '납품 목록', settings: '매장 설정', connections: '거래처 연결', integration: '시스템 연동', commission: '제휴 분석' }[page] || '입고 일정');
  }
  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  function csvCell(v) {
    let s = String(v == null ? '' : v);
    if (/^[\s]*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportCSV() {
    const o = selectedStore(), rows = [['date', 'supplierName', 'item', 'category', 'windowStart', 'windowEnd', 'duration', 'start', 'amount', 'state']];
    for (const d of view.deliveries) rows.push([d.date, d.supplierName, d.item, category(d, view.stores.find(x => x.id === d.storeId))?.name || '', D.time(d.windowStart),
      D.time(d.windowEnd), d.duration, D.time(d.start), d.amount, statusLabel[d.state]]);
    download('브루슬롯_납품목록.csv', '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
  }
  const importHeaders = ['supplierName', 'item', 'category', 'date', 'windowStart', 'windowEnd', 'duration', 'start', 'amount', 'quantity'];
  async function template() {
    const o = selectedStore();
    if (!o) return;
    const start = o.open, end = Math.min(o.close, start + 90);
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('납품');
    ws.addRow(importHeaders);
    ws.addRow(['예시 공급사', '예시 품목', o.categories[0].name, date, D.time(start), D.time(end), o.categories[0].duration, D.time(start), 0, 1]);
    ws.columns.forEach(c => { c.width = 19; });
    const data = await wb.xlsx.writeBuffer();
    download('브루슬롯_가져오기양식.xlsx', data, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', quoted = false;
    text = text.replace(/^\ufeff/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && c === ',') { row.push(cell); cell = ''; }
      else if (!quoted && (c === '\n' || c === '\r')) {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); if (row.some(x => x.trim())) rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (quoted) throw new Error('CSV 따옴표가 닫히지 않았습니다.');
    row.push(cell); if (row.some(x => x.trim())) rows.push(row); return rows;
  }
  function excelValue(v, key) {
    if (v == null) return '';
    if (v instanceof Date) return key === 'date' ? v.toISOString().slice(0, 10) : v.toISOString().slice(11, 16);
    if (typeof v === 'number' && ['windowStart', 'windowEnd', 'start'].includes(key)) return D.time(Math.round((v % 1) * 1440));
    if (typeof v === 'object') return v.text ?? v.result ?? '';
    return String(v).trim();
  }
  async function readImport(file) {
    if (!file || file.size > 3000000) throw new Error('3MB 이하의 CSV 또는 XLSX 파일을 선택하세요.');
    let rows;
    if (/\.xlsx$/i.test(file.name)) {
      const bytes = await file.arrayBuffer(); BrewZip.validate(bytes);
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(bytes);
      const ws = wb.worksheets[0]; if (!ws) throw new Error('워크시트가 없습니다.');
      if (ws.rowCount > 41) throw new Error('최대 40행까지 가져올 수 있습니다.');
      rows = []; ws.eachRow(r => rows.push(r.values.slice(1)));
    } else if (/\.csv$/i.test(file.name)) rows = parseCSV(await file.text());
    else throw new Error('CSV 또는 XLSX 파일을 선택하세요.');
    if (rows.length < 2 || rows.length > 41) throw new Error('제목과 1~40개의 데이터 행이 필요합니다.');
    const headers = rows[0].map(x => String(x).trim());
    if (!importHeaders.slice(0, 8).every(k => headers.includes(k))) throw new Error('양식의 열 이름을 확인해 주세요.');
    const o = selectedStore();
    importRows = rows.slice(1).map((r, i) => {
      const v = Object.fromEntries(headers.map((k, j) => [k, excelValue(r[j], k)]));
      const cat = o.categories.find(c => c.name === v.category || c.id === v.category);
      if (!cat) throw new Error((i + 2) + '행 품목 유형을 찾을 수 없습니다.');
      return { supplierName: v.supplierName, supplierId: view.suppliers.find(s => s.name === v.supplierName)?.id || '',
        item: v.item, categoryId: cat.id, date: v.date, windowStart: D.minute(v.windowStart), windowEnd: D.minute(v.windowEnd),
        duration: Number(v.duration), start: D.minute(v.start), amount: Number(v.amount || 0), quantity: Number(v.quantity || 1) };
    });
    modal('가져오기 확인', '<div class="stack"><p>' + importRows.length + '건을 등록할 준비가 됐습니다.</p><div>' +
      importRows.slice(0, 5).map(r => '<div class="delivery-row"><span class="row-copy"><strong>' + esc(r.item) +
        '</strong><small>' + esc(r.date) + ' · ' + D.time(r.start) + '</small></span></div>').join('') + '</div>' +
      '<p class="hint">가져온 일정은 거래처 확인 대기로 등록됩니다.</p></div><div class="form-actions">' + button('가져오기', 'confirm-import', 'primary', 'check') + '</div>');
  }
  function updateCommission() {
    const month = $('#commission-month')?.value, rate = Number($('#commission-rate')?.value);
    if (!month || !Number.isFinite(rate) || rate < 0 || rate > 10) return;
    date = month + '-01';
    try { localStorage.setItem('brewslot-rate', String(rate)); } catch {}
    const ds = view.deliveries.filter(d => d.date.startsWith(month) && d.state === 'delivered' && d.supplierId);
    const volume = ds.reduce((a, d) => a + Number(d.amount || 0), 0);
    $('#commission-result').innerHTML = [['연결 완료 거래', ds.length + '건'], ['거래 금액', volume.toLocaleString('ko-KR') + '원'],
      ['가정 수수료', Math.round(volume * rate / 100).toLocaleString('ko-KR') + '원']].map(([k, v]) => '<div><small>' + k + '</small><b>' + v + '</b></div>').join('');
  }
  function setRegisterRole() {
    const select = $('#register-role'); if (!select) return;
    const staff = select.value === 'staff', org = $('#org-field'), inv = $('#staff-field');
    org.hidden = staff; org.querySelector('input').required = !staff;
    inv.hidden = !staff; inv.querySelector('input').required = staff;
  }
  async function logout() {
    if (mode === 'live') {
      try { await request('POST', '/api/auth/logout'); } catch {}
      try { sessionStorage.removeItem('brewslot-token:' + apiBase); } catch {}
    }
    token = ''; mode = 'demo'; role = 'store'; page = 'schedule'; storeId = ''; settingsDraft = null;
    await refresh(); closeModal(); render(); toast('체험 모드로 이동했습니다.');
  }
  function confirmAction(title, message, action, data = {}) {
    modal(title, '<p>' + esc(message) + '</p><div class="form-actions">' + button('돌아가기', 'close', 'small') +
      button('확인', 'confirm-action', 'primary', 'check') + '</div>');
    $('#dialog-body [data-action="confirm-action"]')._task = { action, data };
  }
  async function deliveryAction(action, id, revision) {
    let path = '/api/deliveries/' + encodeURIComponent(id) + '/', payload = { revision: Number(revision) };
    if (action === 'accept') {
      const d = view.deliveries.find(x => x.id === id);
      if (d && !await confirmCalendar([d.date])) return;
    }
    if (action === 'accept' || action === 'reject') { path += 'respond'; payload.action = action; }
    else if (action === 'lock') {
      path += 'lock'; payload.locked = !view.deliveries.find(d => d.id === id).locked;
    } else path += action;
    await request('POST', path, payload);
    await changed({ accept: '일정을 확정했습니다.', reject: '제안을 거절했습니다.', lock: '고정 상태를 변경했습니다.',
      complete: '입고 완료로 기록했습니다.', cancel: '일정을 취소했습니다.' }[action] || '저장했습니다.');
  }
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-action]'); if (!el || el.disabled) return;
    if (Date.now() - lastDrag < 250 && el.matches('.gantt-open')) return;
    const a = el.dataset.action;
    try {
      switch (a) {
        case 'close': closeModal(); break;
        case 'close-inspector': closeInspector(); break;
        case 'refresh-inspector': {
          const draft = $('#inspector [name="text"]')?.value || ''; await refresh(); render();
          const field = $('#inspector [name="text"]'); if (field) field.value = draft;
          toast('상세 내용을 새로고침했습니다.'); break;
        }
        case 'home': page = 'schedule'; settingsDraft = null; render(); break;
        case 'nav': if (inspectorId) closeInspector(); page = el.dataset.page; settingsDraft = null; selectedIds.clear(); issueFilter = ''; render(); break;
        case 'demo-role':
          if (mode !== 'demo') break;
          role = el.dataset.role; try { localStorage.setItem('brewslot-demo-role', role); } catch {}
          if (inspectorId) closeInspector(); selectedIds.clear(); issueFilter = '';
          page = 'schedule'; storeId = ''; settingsDraft = null; await refresh(); closeModal(); render(); break;
        case 'date': date = el.dataset.date; render(); break;
        case 'day-prev': date = D.addDays(date, -1); render(); break;
        case 'day-next': date = D.addDays(date, 1); render(); break;
        case 'today': date = D.seoulDate(); selectedIds.clear(); render(); break;
        case 'view-mode': viewMode = el.dataset.mode; if (viewMode === 'space' && storeId === '*') { storeId = view.stores[0]?.id || ''; toast('공간은 매장별로 표시합니다.'); }
          if (viewMode === 'week' || viewMode === 'month') { boardScope = viewMode; selectedIds.clear(); }
          else if (viewMode === 'time' || viewMode === 'space') { boardScope = 'day'; selectedIds.clear(); } render(); break;
        case 'scope': boardScope = el.dataset.scope; selectedIds.clear();
          if (boardScope !== 'day' && viewMode !== 'list') viewMode = boardScope;
          else if (boardScope === 'day' && ['week', 'month'].includes(viewMode)) viewMode = 'time'; render(); break;
        case 'issue-filter': issueFilter = issueFilter === el.dataset.filter ? '' : el.dataset.filter; selectedIds.clear();
          viewMode = boardScope === 'day' ? 'time' : boardScope; render(); break;
        case 'clear-filter': issueFilter = ''; render(); break;
        case 'board-prev': case 'board-next': {
          const n = a === 'board-prev' ? -1 : 1;
          const period = viewMode === 'list' ? boardScope : viewMode;
          date = period === 'month' ? shiftMonth(date, n) : D.addDays(date, n * (period === 'week' ? 7 : 1)); selectedIds.clear(); render(); break;
        }
        case 'open-day': date = el.dataset.date; viewMode = 'time'; boardScope = 'day'; selectedIds.clear(); render(); break;
        case 'clear-selection': selectedIds.clear(); render(); break;
        case 'bulk': bulkModal(); break;
        case 'detail': detail(el.dataset.id); break;
        case 'zone': zoneModal(el.dataset.id); break;
        case 'layout-edit': layoutModal(); break;
        case 'edit': editForm(el.dataset.id); break;
        case 'add': addForm(); break;
        case 'propose': propose(el.dataset.id); break;
        case 'auto': await autoModal(); break;
        case 'apply-plan': {
          const dates = (el._changes || []).map(c => view.deliveries.find(d => d.id === c.id)?.date).filter(Boolean);
          if (!await confirmCalendar(dates)) break;
          const result = await request('POST', '/api/plan/apply', { changes: el._changes || [] });
          await changed(result.downstreamWarnings ? '변경을 제안했습니다. 후속 일정을 확인해 주세요.' : '변경 제안을 등록했습니다.'); break;
        }
        case 'accept': case 'reject': case 'complete': case 'lock':
          await deliveryAction(a, el.dataset.id, el.dataset.revision); break;
        case 'cancel':
          confirmAction('일정 취소', '이 일정을 취소할까요? 기존 확정 시간도 해제됩니다.', 'cancel', { id: el.dataset.id, revision: el.dataset.revision }); break;
        case 'confirm-action': {
          const t = el._task;
          if (t.action === 'cancel') await deliveryAction('cancel', t.data.id, t.data.revision);
          else if (t.action === 'reset-demo') { BrewDemo.reset(); role = 'store'; page = 'schedule'; storeId = ''; await changed('체험 데이터를 초기화했습니다.'); }
          else if (t.action === 'revoke-key') { await request('POST', '/api/keys/revoke', t.data); closeModal(); await keysModal(); toast('API 키를 폐기했습니다.'); }
          break;
        }
        case 'add-resource':
          captureSettings(); if (settingsDraft.resources.length >= 12) throw new Error('자원은 최대 12개입니다.');
          settingsDraft.resources.push({ id: D.uid(), name: '', capacity: 1 }); render(); break;
        case 'remove-resource':
          captureSettings(); if (settingsDraft.resources.length <= 1) throw new Error('자원이 하나 이상 필요합니다.');
          settingsDraft.resources.splice(Number(el.dataset.index), 1); render(); break;
        case 'add-category':
          captureSettings(); if (settingsDraft.categories.length >= 20) throw new Error('유형은 최대 20개입니다.');
          settingsDraft.categories.push({ id: D.uid(), name: '', duration: 20, req: {} }); render(); break;
        case 'remove-category':
          captureSettings(); if (settingsDraft.categories.length <= 1) throw new Error('유형이 하나 이상 필요합니다.');
          settingsDraft.categories.splice(Number(el.dataset.index), 1); render(); break;
        case 'invite-supplier': await inviteModal('supplier'); break;
        case 'invite-staff': await inviteModal('staff'); break;
        case 'connect': connectModal(); break;
        case 'copy-code':
          await navigator.clipboard.writeText($('#invite-code').textContent); toast('초대 코드를 복사했습니다.'); break;
        case 'keys': await keysModal(); break;
        case 'new-key': {
          const r = await request('POST', '/api/keys');
          modal('새 API 키', '<p>지금 안전한 곳에 저장하세요. 이 키는 다시 표시되지 않습니다.</p><div class="code-box" id="invite-code">' +
            esc(r.token) + '</div><div class="form-actions">' + button('복사', 'copy-code', 'primary', 'link') + '</div>'); break;
        }
        case 'revoke-key':
          confirmAction('API 키 폐기', '이 키를 폐기하면 연동 요청이 중단됩니다.', 'revoke-key', { suffix: el.dataset.suffix }); break;
        case 'account': accountModal(); break;
        case 'help': helpModal(); break;
        case 'install': await installApp(); break;
        case 'auth': authModal(); break;
        case 'auth-tab': authModal(el.dataset.type); setRegisterRole(); break;
        case 'server': serverModal(); break;
        case 'logout': await logout(); break;
        case 'reset-demo':
          confirmAction('체험 데이터 초기화', '이 브라우저의 체험 변경사항을 지울까요?', 'reset-demo'); break;
        case 'import': $('#import-file').click(); break;
        case 'confirm-import':
          if (!await confirmCalendar((importRows || []).map(r => r.date))) break;
          await request('POST', '/api/import', { rows: importRows }); importRows = null; await changed('납품 일정을 가져왔습니다.'); break;
        case 'export': exportCSV(); break;
        case 'template': await template(); break;
      }
    } catch (err) { error(err); }
  });
  document.addEventListener('change', async e => {
    const el = e.target;
    try {
      if (el.id === 'date-picker' && D.dateOK(el.value)) { date = el.value; selectedIds.clear(); render(); }
      if (el.id === 'store-picker') { storeId = el.value; if (storeId === '*' && viewMode === 'space') viewMode = 'time'; selectedIds.clear(); render(); }
      if (el.id === 'group-by') { groupBy = el.value; render(); }
      if (el.dataset.selectId) {
        if (el.checked) selectedIds.add(el.dataset.selectId); else selectedIds.delete(el.dataset.selectId);
        const id = el.dataset.selectId; render(); document.querySelector('[data-select-id="' + CSS.escape(id) + '"]')?.focus();
      }
      if (el.id === 'form-store') updateCategories(el.value);
      if (el.id === 'form-category') {
        const o = view.stores.find(x => x.id === el.dataset.store), c = o?.categories.find(x => x.id === el.value);
        if (c) el.form.elements.duration.value = c.duration;
      }
      if (el.id === 'vendor-select') {
        const f = $('#vendor-name-field'); f.hidden = !!el.value; f.querySelector('input').required = !el.value;
      }
      if (el.id === 'register-role') setRegisterRole();
      if (el.id === 'import-file') { const f = el.files[0]; el.value = ''; if (f) await readImport(f); }
      if (el.id === 'commission-month' || el.id === 'commission-rate') updateCommission();
    } catch (err) { error(err); }
  });
  document.addEventListener('input', e => {
    const el = e.target;
    if (el.id === 'list-search') {
      const q = el.value.trim().toLowerCase();
      const ds = view.deliveries.filter(d => d.state !== 'cancelled' && (d.item + ' ' + d.supplierName).toLowerCase().includes(q))
        .sort((a, b) => b.date.localeCompare(a.date) || a.start - b.start);
      $('#list-table').innerHTML = deliveryTable(ds);
    }
    if (el.id === 'space-range') {
      spaceTime = Number(el.value); const o = selectedStore();
      const html = resourceView(dayDeliveries(), o), tmp = document.createElement('div'); tmp.innerHTML = html;
      $('#resource-grid').innerHTML = tmp.querySelector('#resource-grid').innerHTML; $('#space-label').textContent = D.time(spaceTime);
    }
    if (el.matches('[data-x],[data-y]')) {
      const i = el.dataset.x ?? el.dataset.y, z = $('#layout-floor [data-index="' + i + '"]');
      if (z) { if (el.dataset.x != null) z.style.left = el.value + '%'; else z.style.top = el.value + '%'; }
    }
  });
  document.addEventListener('submit', async e => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(f)), kind = f.dataset.form;
    const submit = f.querySelector('[type=submit]'); if (submit) submit.disabled = true;
    try {
      if (kind === 'add') {
        if (!await confirmCalendar([fd.date])) return;
        const b = { ...fd, storeId: fd.storeId || selectedStore()?.id, windowStart: D.minute(fd.windowStart), windowEnd: D.minute(fd.windowEnd),
          start: D.minute(fd.start), duration: Number(fd.duration), quantity: Number(fd.quantity || 1), amount: Number(fd.amount || 0) };
        await request('POST', '/api/deliveries', b); date = b.date; await changed('납품 제안을 등록했습니다.');
      } else if (kind === 'edit') {
        const b = { ...fd, windowStart: D.minute(fd.windowStart), windowEnd: D.minute(fd.windowEnd),
          start: D.minute(fd.start), duration: Number(fd.duration), quantity: Number(fd.quantity || 1), amount: Number(fd.amount || 0), revision: Number(f.dataset.revision) };
        await request('POST', '/api/deliveries/' + f.dataset.id + '/edit', b); await changed('납품 제안을 수정했습니다.');
      } else if (kind === 'layout') {
        const o = f._layout;
        o.resources.forEach((r, i) => {
          r.x = Number(f.querySelector('[data-x="' + i + '"]').value); r.y = Number(f.querySelector('[data-y="' + i + '"]').value);
        });
        await request('POST', '/api/settings', o); await changed('자원 배치도를 저장했습니다.');
      } else if (kind === 'propose') {
        if (!await confirmCalendar([fd.date])) return;
        const result = await request('POST', '/api/deliveries/' + f.dataset.id + '/propose', { date: fd.date, start: D.minute(fd.start), reason: fd.reason, revision: Number(f.dataset.revision) });
        await changed(result.downstreamWarnings ? '변경을 제안했습니다. 후속 일정의 순서를 확인해 주세요.' : '일정 변경을 제안했습니다.');
      } else if (kind === 'comment') {
        await request('POST', '/api/deliveries/' + f.dataset.id + '/comment', { text: fd.text });
        await refresh(); render(); toast('댓글을 등록했습니다.');
      } else if (kind === 'bulk') {
        const items = view.deliveries.filter(d => selectedIds.has(d.id)).map(d => ({ id: d.id, revision: d.revision }));
        if (!await confirmCalendar(view.deliveries.filter(d => selectedIds.has(d.id)).map(d => D.addDays(d.date, Number(fd.days))))) return;
        const result = await request('POST', '/api/deliveries/bulk-propose', { items, days: Number(fd.days), reason: fd.reason });
        selectedIds.clear(); await changed(result.downstreamWarnings ? '일괄 제안했습니다. 후속 일정을 확인해 주세요.' : '일괄 변경을 제안했습니다.');
      } else if (kind === 'settings') {
        captureSettings(); await request('POST', '/api/settings', settingsDraft); settingsDraft = null; await changed('매장 설정을 저장했습니다.');
      } else if (kind === 'connect') {
        await request('POST', '/api/connect', fd); await changed('매장을 연결했습니다.');
      } else if (kind === 'server') {
        const u = new URL(fd.url);
        if (!['https:', 'http:'].includes(u.protocol) || (u.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(u.hostname)) ||
            u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('HTTPS 서버의 기본 주소를 입력해 주세요.');
        if (mode === 'live') throw new Error('먼저 로그아웃해 주세요.');
        apiBase = u.origin; token = ''; try { localStorage.setItem('brewslot-api', apiBase); } catch {}
        authModal(); toast('서버 주소를 저장했습니다.');
      } else if (kind === 'auth') {
        const r = await request('POST', '/api/auth/' + (f.dataset.type === 'register' ? 'register' : 'login'), fd, false);
        token = r.token; try { sessionStorage.setItem('brewslot-token:' + apiBase, token); } catch {}
        mode = 'live'; page = 'schedule'; storeId = ''; settingsDraft = null;
        await refresh(); closeModal(); render(); toast('운영 계정에 연결했습니다.');
      }
    } catch (err) { error(err); }
    finally { if (submit) submit.disabled = false; }
  });
  let layoutDrag = null, ganttDrag = null, calendarDrag = '';
  document.addEventListener('dragstart', e => {
    const el = e.target.closest('[data-drag-id][draggable="true"]'); if (!el) return;
    calendarDrag = el.dataset.dragId; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', calendarDrag);
  });
  document.addEventListener('dragover', e => {
    const day = e.target.closest('[data-drop-date]'); if (!day || !calendarDrag) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  });
  document.addEventListener('drop', e => {
    const day = e.target.closest('[data-drop-date]'), d = view.deliveries.find(x => x.id === calendarDrag);
    if (!day || !d || !calendarDrag) return;
    e.preventDefault(); if (day.dataset.dropDate !== d.date) propose(d.id, d.start, day.dataset.dropDate); calendarDrag = '';
  });
  document.addEventListener('dragend', () => { calendarDrag = ''; });
  $('#inspector-backdrop').addEventListener('click', closeInspector);
  document.addEventListener('keydown', e => {
    if (!inspectorId || $('#dialog').open || $('#calendar-warning').open) return;
    if (e.key === 'Escape') { e.preventDefault(); closeInspector(); return; }
    if (e.key !== 'Tab') return;
    const nodes = [...$('#inspector').querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]')].filter(x => x.getClientRects().length);
    if (!nodes.length) return;
    if (e.shiftKey && document.activeElement === nodes[0]) { e.preventDefault(); nodes.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === nodes.at(-1)) { e.preventDefault(); nodes[0].focus(); }
  });
  document.addEventListener('pointerdown', e => {
    const zone = e.target.closest('.layout-zone');
    if (zone && e.button === 0) {
      layoutDrag = { zone, pointer: e.pointerId }; zone.setPointerCapture(e.pointerId); return;
    }
    const bar = e.target.closest('.gantt-open');
    if (bar && e.button === 0 && e.pointerType !== 'touch') {
      const el = bar.closest('.gantt-event'), d = view.deliveries.find(x => x.id === el.dataset.id);
      if (!d || d.locked || d.state === 'delivered') return;
      const track = el.parentElement, bounds = track.getBoundingClientRect();
      ganttDrag = { el, bar, d, x: e.clientX, pointer: e.pointerId, width: bounds.width, span: Number(el.dataset.span), moved: false, target: d.start,
        offset: parseFloat(el.style.getPropertyValue('--offset')) };
      bar.setPointerCapture(e.pointerId); return;
    }
  });
  document.addEventListener('pointermove', e => {
    if (layoutDrag && layoutDrag.pointer === e.pointerId) {
      const z = layoutDrag.zone, bounds = $('#layout-floor').getBoundingClientRect(), i = z.dataset.index;
      const x = Math.max(12, Math.min(88, Math.round((e.clientX - bounds.left) / bounds.width * 100)));
      const y = Math.max(15, Math.min(85, Math.round((e.clientY - bounds.top) / bounds.height * 100)));
      z.style.left = x + '%'; z.style.top = y + '%';
      $('#dialog-body [data-x="' + i + '"]').value = x; $('#dialog-body [data-y="' + i + '"]').value = y;
      return;
    }
    if (ganttDrag && ganttDrag.pointer === e.pointerId) {
      const g = ganttDrag, delta = e.clientX - g.x;
      if (Math.abs(delta) < 6 && !g.moved) return;
      g.moved = true; g.el.classList.add('dragging');
      const o = view.stores.find(x => x.id === g.d.storeId), lo = Math.max(o.open, g.d.windowStart), hi = Math.min(o.close, g.d.windowEnd) - g.d.duration;
      g.target = Math.max(lo, Math.min(hi, g.d.start + Math.round(delta / g.width * g.span / 5) * 5));
      g.el.style.setProperty('--offset', (g.offset + (g.target - g.d.start) / g.span * 100) + '%'); return;
    }
  });
  function finishGantt(e, cancelled) {
    if (!ganttDrag || ganttDrag.pointer !== e.pointerId) return;
    const g = ganttDrag; ganttDrag = null; g.el.style.setProperty('--offset', g.offset + '%'); g.el.classList.remove('dragging');
    if (g.moved) { lastDrag = Date.now(); if (!cancelled && g.target !== g.d.start) propose(g.d.id, g.target); }
  }
  document.addEventListener('pointerup', e => { if (layoutDrag?.pointer === e.pointerId) layoutDrag = null; finishGantt(e, false); });
  document.addEventListener('pointercancel', e => { if (layoutDrag?.pointer === e.pointerId) layoutDrag = null; finishGantt(e, true); });
  window.addEventListener('storage', async e => {
    if (mode === 'demo' && e.key === 'brewslot-demo-v1' && !$('#dialog').open && !inspectorId) {
      try { const before = pendingRevisions(); BrewDemo.reload(); await refresh(); if (page !== 'settings') render(); notifyIncoming(before); } catch {}
    }
  });
  async function init() {
    if (token && apiBase !== null) {
      try { mode = 'live'; await refresh(); render(); return; }
      catch { mode = 'demo'; token = ''; try { sessionStorage.removeItem('brewslot-token:' + apiBase); } catch {} }
    }
    await refresh(); render();
  }
  setInterval(async () => {
    if (mode !== 'live' || document.hidden || $('#dialog').open || page === 'settings') return;
    try {
      const previous = lastSnapshot, before = pendingRevisions(); await refresh();
      if (previous !== lastSnapshot) {
        const draft = inspectorId && $('#inspector [name="text"]')?.value;
        if (!draft) render();
        else toast('새 일정 정보가 있습니다. 상세 패널을 새로고침해 주세요.');
        notifyIncoming(before);
      }
    } catch { /* Keep the last view while the server is unavailable. */ }
  }, 15000);
  init().catch(error);
})();
