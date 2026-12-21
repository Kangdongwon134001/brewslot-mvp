(function () {
  'use strict';
  const D = BrewDomain, $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = name => '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const button = (label, action, kind = '', ico = '', extra = '') => '<button type="button" class="button ' + kind + '" data-action="' + action + '" ' + extra + '>' + (ico ? icon(ico) : '') + esc(label) + '</button>';
  const fmtDate = (date, options) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', ...options }).format(new Date(date + 'T12:00:00Z'));
  const statusLabel = { pending: '확인 대기', confirmed: '확정', delivered: '입고 완료', cancelled: '취소' };
  let role = 'store', mode = 'demo', view = null, page = 'schedule', date = D.seoulDate(), storeId = '', viewMode = 'time', spaceTime = 510;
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
  function error(e) {
    const text = e?.message || '요청을 처리하지 못했습니다.';
    if ($('#dialog').open) { $('#dialog-error').textContent = text; $('#dialog-error').hidden = false; }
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
    if (!view.stores.some(o => o.id === storeId)) storeId = view.stores[0]?.id || '';
    if (!view.user || !selectedStore()) viewMode = 'time';
  }
  async function changed(message) { await refresh(); closeModal(); render(); toast(message); }
  function navItems() {
    return isSupplier()
      ? [['schedule', '납품 일정', 'calendar'], ['list', '납품 요청', 'box'], ['connections', '연결 매장', 'store'], ['integration', '시스템 연동', 'link'], ['commission', '제휴 분석', 'chart']]
      : [['schedule', '입고 일정', 'calendar'], ['list', '납품 목록', 'box'], ['settings', '매장 설정', 'settings'], ['connections', '거래처 연결', 'link'], ['commission', '제휴 분석', 'chart']];
  }
  function header() {
    const items = navItems();
    if (!items.some(x => x[0] === page)) page = 'schedule';
    $('#navigation').innerHTML = items.map(([id, name, ico]) => '<button class="nav-button ' + (page === id ? 'active' : '') + '" data-action="nav" data-page="' + id + '" ' + (page === id ? 'aria-current="page"' : '') + '>' + icon(ico) + '<span>' + esc(name) + '</span></button>').join('');
    $('#account').innerHTML = '<button class="account-button" data-action="account"><span class="avatar">' + icon(isSupplier() ? 'truck' : 'store') + '</span><span>' + esc(view.org.name) + '</span>' + icon('down') + '</button>';
    $('#modebar').innerHTML = mode === 'demo'
      ? '<div class="mode-inner"><div class="mode-copy"><strong>체험 모드</strong><span>예시 일정은 이 브라우저에 저장됩니다.</span></div><div class="mode-actions"><div class="segmented" aria-label="체험 역할"><button data-action="demo-role" data-role="store" class="' + (role === 'store' ? 'active' : '') + '">매장</button><button data-action="demo-role" data-role="supplier" class="' + (role === 'supplier' ? 'active' : '') + '">납품업체</button></div><button class="text-button" data-action="auth">실제 운영</button></div></div>'
      : '<div class="mode-inner"><div class="mode-copy"><strong>운영 계정</strong><span>서버에 저장된 일정입니다.</span></div><button class="text-button" data-action="logout">로그아웃</button></div>';
  }
  function head(title, description, actions = '') {
    return '<div class="page-head"><div><h1>' + esc(title) + '</h1><p>' + esc(description) + '</p></div><div class="actions">' + actions + '</div></div>';
  }
  function datePanel() {
    const day = new Date(date + 'T12:00:00Z').getUTCDay(), monday = D.addDays(date, -((day + 6) % 7));
    const days = Array.from({ length: 7 }, (_, i) => D.addDays(monday, i));
    return '<section class="date-panel"><div class="date-head"><strong>' + esc(fmtDate(date, { year: 'numeric', month: 'long' })) + '</strong>' +
      '<div class="date-controls"><button class="icon-button" data-action="day-prev" aria-label="이전 날"><span class="rotate">' + icon('chevron') + '</span></button>' +
      '<input aria-label="날짜 선택" id="date-picker" type="date" value="' + date + '">' +
      '<button class="icon-button" data-action="day-next" aria-label="다음 날">' + icon('chevron') + '</button>' +
      '<button class="button small" data-action="today">오늘</button></div></div><div class="week">' +
      days.map(d => '<button class="day ' + (d === date ? 'active' : '') + '" data-action="date" data-date="' + d + '" aria-pressed="' + (d === date) + '"><span>' + esc(fmtDate(d, { weekday: 'short' })) + '</span><b>' + Number(d.slice(-2)) + '</b></button>').join('') + '</div></section>';
  }
  function storePicker() {
    if (!isSupplier() || view.stores.length < 2) return '';
    return '<label class="field" style="margin-bottom:14px;max-width:300px">매장 선택<select id="store-picker">' + view.stores.map(o => '<option value="' + esc(o.id) + '" ' + (o.id === selectedStore()?.id ? 'selected' : '') + '>' + esc(o.name) + '</option>').join('') + '</select></label>';
  }
  function issues(ds, o) {
    return D.proposedIssues(ds, o, view.busy.filter(b => b.storeId === o.id && b.date === date));
  }
  function layoutEvents(ds, start, scale) {
    const sorted = ds.slice().sort((a, b) => a.start - b.start || b.duration - a.duration);
    const groups = []; let current = [], bottom = -1;
    for (const d of sorted) {
      const top = (d.start - start) * scale, end = top + Math.max(76, d.duration * scale - 4);
      if (current.length && top >= bottom) { groups.push(current); current = []; bottom = -1; }
      current.push({ d, top, end }); bottom = Math.max(bottom, end);
    }
    if (current.length) groups.push(current);
    return groups.flatMap(g => {
      const lanes = [];
      for (const x of g) {
        let lane = lanes.findIndex(end => end <= x.top);
        if (lane < 0) lane = lanes.length;
        lanes[lane] = x.end; x.lane = lane;
      }
      return g.map(x => ({ ...x, count: lanes.length }));
    });
  }
  function timeline(ds, o, problems) {
    const start = Math.max(0, Math.floor(Math.min(o.open, ...ds.map(d => d.start)) / 30) * 30);
    const end = Math.min(1440, Math.ceil(Math.max(start + 180, ...ds.map(d => d.start + d.duration + 25)) / 30) * 30);
    const scale = 3.6, height = (end - start) * scale;
    let labels = '', lines = '';
    for (let t = start; t <= end; t += 30) {
      const y = (t - start) * scale;
      lines += '<i class="gridline ' + (t % 60 ? 'half' : '') + '" style="top:' + y + 'px"></i>';
      if (t % 60 === 0 || end - start < 210) labels += '<span class="time-label" style="top:' + y + 'px">' + D.time(t) + '</span>';
    }
    const layout = layoutEvents(ds, start, scale), lanes = Math.max(1, ...layout.map(x => x.count));
    const events = layout.map(x => {
      const d = x.d, width = 100 / x.count, top = x.top;
      return '<button class="event tone-' + tone(d, o) + (problems[d.id] ? ' conflict' : '') + '" data-action="detail" data-id="' + esc(d.id) +
        '" data-start="' + d.start + '" data-scale="' + scale + '" style="top:var(--event-top,' + top + 'px);height:var(--event-height,' + (x.end - x.top) + 'px);left:var(--event-left,calc(' + (x.lane * width) + '% + 5px));width:var(--event-width,calc(' + width + '% - 10px))" title="' +
        esc(d.item + ' · ' + labelTime(d) + ' · ' + d.supplierName) + '" aria-label="' +
        esc(d.item + ' ' + labelTime(d) + ', ' + d.supplierName + ', ' + statusLabel[d.state] + (problems[d.id] ? ', 자원 겹침' : '')) + '">' +
        '<span class="event-copy"><strong>' + esc(d.item) + '</strong><small class="event-time">' + esc(labelTime(d)) + '</small><small class="event-supplier">' + esc(d.supplierName) + '</small></span>' +
        (d.locked ? icon('lock') : '<span class="handle" aria-hidden="true"><i></i><i></i><i></i></span>') + '</button>';
    }).join('');
    return '<div class="timeline-scroll"><div class="timeline" data-lanes="' + lanes + '" style="height:var(--timeline-height,' + height + 'px)"><div class="time-axis">' + labels +
      '</div><div class="plot">' + lines + events + '</div></div></div>';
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
    let html = head(isSupplier() ? '납품 일정' : '매장 입고 일정', isSupplier() ? '연결된 매장에 납품 시간을 제안하고 확인하세요.' : '납품 시간과 검수 자원을 한눈에 조율하세요.', actions);
    if (!o) return html + '<section class="panel empty"><strong>연결된 매장이 없어요</strong>매장에서 받은 초대 코드로 먼저 연결해 주세요.' + button('매장 연결', 'connect', 'primary', 'link') + '</section>';
    const ds = dayDeliveries().sort((a, b) => a.start - b.start), problems = issues(ds, o);
    const conflicts = ds.filter(d => problems[d.id]), pending = ds.filter(d => d.state === 'pending');
    const plan = !isSupplier() && conflicts.length ? D.plan(ds, o) : null;
    const change = plan?.changes[0], changed = ds.find(d => d.id === change?.id);
    html += storePicker() + datePanel() + '<div class="workbench"><section class="panel"><div class="panel-head"><div><h2>' + (viewMode === 'space' ? '자원 배치도' : '입고 타임라인') + '</h2><p>' + (viewMode === 'space' ? '기준 시간을 바꿔 자원 사용량을 확인하세요.' : '일정을 눌러 상세 내용을 확인하세요. <span class="drag-hint">시간표에서는 끌어서 시간을 제안할 수도 있어요.</span>') + '</p></div>' +
      '<div class="segmented view-switch" aria-label="일정 보기 방식"><button data-action="view-mode" data-mode="time" aria-pressed="' + (viewMode === 'time') + '" class="' + (viewMode === 'time' ? 'active' : '') + '">시간</button>' +
      '<button data-action="view-mode" data-mode="space" aria-pressed="' + (viewMode === 'space') + '" class="' + (viewMode === 'space' ? 'active' : '') + '">공간</button></div></div>';
    html += viewMode === 'space' ? resourceView(ds, o) : timeline(ds, o, problems);
    html += '</section><aside class="side-stack"><section class="panel side-section"><div class="section-heading">' + icon('alert') + '<h2>일정 점검</h2></div>' +
      '<p class="description">' + ds.length + '건의 입고 일정</p>';
    if (conflicts.length) {
      html += '<div class="alert-box"><h3>' + icon('alert') + ' 자원 겹침 ' + conflicts.length + '건</h3><p>' +
        (changed ? esc(changed.item) + ' 시간을 조정하는 배치안을 확인하세요.' : '겹친 일정의 시간과 필요 자원을 확인해 주세요.') + '</p>';
      if (change && changed) html += '<div class="compare"><div><small>현재</small><b>' + D.time(change.from) + '</b></div>' + icon('chevron') +
        '<div><small>제안</small><b>' + D.time(change.to) + '</b></div></div>' + button('배치안 확인', 'auto', 'small', 'spark');
      else if (!isSupplier()) html += button('배치안 확인', 'auto', 'small', 'spark');
      else html += button('일정 확인', 'detail', 'small', 'clock', 'data-id="' + esc(conflicts[0].id) + '"');
      html += '</div>';
    } else html += '<div class="okay-box">' + icon('check') + '<span>현재 표시된 일정에 자원 겹침이 없어요.</span></div>';
    if (pending.length) html += '<div class="delivery-list"><p class="hint">확인 대기 ' + pending.length + '건</p>' + pending.map(d => row(d, o)).join('') + '</div>';
    html += '</section><section class="panel side-section"><div class="section-heading">' + icon('box') + '<h2>선택일 납품</h2></div><div class="delivery-list">' +
      (ds.length ? ds.map(d => row(d, o, problems)).join('') : '<p class="hint">등록된 일정이 없습니다.</p>') + '</div></section></aside></div>';
    return html;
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
  function detail(id) {
    const d = view.deliveries.find(x => x.id === id);
    if (!d) throw new Error('일정을 찾을 수 없습니다.');
    const o = view.stores.find(x => x.id === d.storeId), c = category(d, o), live = !['cancelled', 'delivered'].includes(d.state);
    const mayRespond = d.state === 'pending' && (d.pendingBy !== ownSide() || (!d.supplierId && !isSupplier()));
    const fields = [['매장', o?.name], ['거래처', d.supplierName], ['품목 유형', c?.name], ['가능 시간', D.time(d.windowStart) + '–' + D.time(d.windowEnd)],
      ['제안 시간', labelTime(d)], ['작업 시간', d.duration + '분'], ['필요 자원', o?.resources.filter(r => d.req[r.id]).map(r => r.name + ' ' + d.req[r.id]).join(', ')],
      ['거래 금액', Number(d.amount).toLocaleString('ko-KR') + '원']];
    if (d.confirmedStart != null && d.confirmedStart !== d.start) fields.push(['기존 확정', D.time(d.confirmedStart)]);
    let html = '<div class="actions">' + status(d) + '<span class="hint">' + esc(d.date) + '</span></div><div class="detail-grid">' +
      fields.map(([k, v]) => '<div><small>' + esc(k) + '</small><b>' + esc(v) + '</b></div>').join('') + '</div>';
    if (d.notes) html += '<p class="notice">' + esc(d.notes) + '</p>';
    if (mayRespond && !d.supplierId) html += '<p class="notice">전화 등으로 거래처에 확인한 뒤 확정해 주세요.</p>';
    else if (d.state === 'pending') html += '<p class="hint">' + (d.pendingBy === ownSide() ? '상대방의 확인을 기다리고 있어요.' : '상대방이 시간을 제안했어요.') + '</p>';
    html += '<div class="form-actions">';
    if (mayRespond) html += button('거절', 'reject', 'small', '', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"') +
      button(d.supplierId ? '제안 수락' : '확인 후 확정', 'accept', 'primary', 'check', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"');
    if (!d.locked && d.state === 'pending' && d.confirmedStart == null && d.pendingBy === ownSide())
      html += button('제안 수정', 'edit', 'small', 'settings', 'data-id="' + esc(id) + '"');
    if (live && !d.locked) html += button('시간 제안', 'propose', '', 'clock', 'data-id="' + esc(id) + '"');
    if (live && !isSupplier()) {
      html += button(d.locked ? '고정 해제' : '시간 고정', 'lock', 'small', 'lock', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"');
      if (d.state === 'confirmed') html += button('입고 완료', 'complete', 'small', 'check', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"');
      html += button('취소', 'cancel', 'small danger', '', 'data-id="' + esc(id) + '" data-revision="' + d.revision + '"');
    }
    modal(d.item, html + '</div>');
  }
  function propose(id, forced) {
    const d = view.deliveries.find(x => x.id === id);
    if (!d) return;
    modal('입고 시간 제안', '<form data-form="propose" data-id="' + esc(id) + '" data-revision="' + d.revision + '"><div class="stack"><p>' + esc(d.item) + '의 시간 변경을 제안합니다.</p>' +
      '<label class="field">시작 시간<input required type="time" name="start" value="' + D.time(forced ?? d.start) + '"><small>가능 범위 ' + D.time(d.windowStart) + '–' + D.time(d.windowEnd) + ' · 작업 ' + d.duration + '분</small></label>' +
      '<p class="hint">연결된 상대방이 수락하면 확정됩니다.</p></div><div class="form-actions"><button class="button primary" type="submit">시간 제안</button></div></form>');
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
      '<label class="field">가능 시작<input type="time" name="windowStart" value="' + D.time(start) + '" required></label>' +
      '<label class="field">가능 종료<input type="time" name="windowEnd" value="' + D.time(end) + '" required></label>' +
      '<label class="field">검수 시간(분)<input name="duration" type="number" min="5" max="240" value="' + (o.categories[0]?.duration || 20) + '" required></label>' +
      '<label class="field">제안 시작<input type="time" name="start" value="' + D.time(start) + '" required></label>' +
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
    f.elements.amount.value = d.amount; f.elements.notes.value = d.notes || '';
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
      '<label class="field">수령 종료<input type="time" name="close" required value="' + D.time(o.close) + '"></label></div></section>' +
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
        : button('체험 모드로 이동', 'logout', '', 'refresh')) + button('사용 안내', 'help', '', 'help') + '</div></div>');
  }
  function helpModal() {
    modal('브루슬롯 사용 안내', '<div class="stack"><p><strong>매장</strong>에서 납품 가능 시간과 검수 자원을 입력하고 일정을 제안하세요.</p>' +
      '<p><strong>납품업체</strong>는 연결된 매장의 제안을 확인하거나 시간을 다시 제안할 수 있어요.</p>' +
      '<p>일정을 끌거나 자동 배치안을 확인한 뒤 상대방의 수락을 받으세요. 직접 입력한 거래처는 외부 확인 후 확정합니다.</p>' +
      '<p class="hint">공간 화면은 설정한 자원의 사용 상태를 나타냅니다. 제휴 분석은 입력한 거래 금액을 바탕으로 한 가정입니다.</p></div>');
  }
  function render() {
    if (!view) return;
    header();
    const pages = { schedule, list: listPage, settings: settingsPage, connections: connectionsPage, integration: integrationPage, commission: commissionPage };
    $('#main').innerHTML = (pages[page] || schedule)();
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
  const importHeaders = ['supplierName', 'item', 'category', 'date', 'windowStart', 'windowEnd', 'duration', 'start', 'amount'];
  async function template() {
    const o = selectedStore();
    if (!o) return;
    const start = o.open, end = Math.min(o.close, start + 90);
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('납품');
    ws.addRow(importHeaders);
    ws.addRow(['예시 공급사', '예시 품목', o.categories[0].name, date, D.time(start), D.time(end), o.categories[0].duration, D.time(start), 0]);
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
        duration: Number(v.duration), start: D.minute(v.start), amount: Number(v.amount || 0) };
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
    if (action === 'accept' || action === 'reject') { path += 'respond'; payload.action = action; }
    else if (action === 'lock') {
      path += 'lock'; payload.locked = !view.deliveries.find(d => d.id === id).locked;
    } else path += action;
    await request('POST', path, payload);
    await changed({ accept: '일정을 확정했습니다.', reject: '제안을 거절했습니다.', lock: '고정 상태를 변경했습니다.',
      complete: '입고 완료로 기록했습니다.', cancel: '일정을 취소했습니다.' }[action] || '저장했습니다.');
  }
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-action]'); if (!el || el.disabled || Date.now() - lastDrag < 250) return;
    const a = el.dataset.action;
    try {
      switch (a) {
        case 'close': closeModal(); break;
        case 'home': page = 'schedule'; settingsDraft = null; render(); break;
        case 'nav': page = el.dataset.page; settingsDraft = null; render(); break;
        case 'demo-role':
          if (mode !== 'demo') break;
          role = el.dataset.role; try { localStorage.setItem('brewslot-demo-role', role); } catch {}
          page = 'schedule'; storeId = ''; settingsDraft = null; await refresh(); closeModal(); render(); break;
        case 'date': date = el.dataset.date; render(); break;
        case 'day-prev': date = D.addDays(date, -1); render(); break;
        case 'day-next': date = D.addDays(date, 1); render(); break;
        case 'today': date = D.seoulDate(); render(); break;
        case 'view-mode': viewMode = el.dataset.mode; render(); break;
        case 'detail': detail(el.dataset.id); break;
        case 'zone': zoneModal(el.dataset.id); break;
        case 'layout-edit': layoutModal(); break;
        case 'edit': editForm(el.dataset.id); break;
        case 'add': addForm(); break;
        case 'propose': propose(el.dataset.id); break;
        case 'auto': await autoModal(); break;
        case 'apply-plan':
          await request('POST', '/api/plan/apply', { changes: el._changes || [] }); await changed('변경 제안을 등록했습니다.'); break;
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
        case 'auth': authModal(); break;
        case 'auth-tab': authModal(el.dataset.type); setRegisterRole(); break;
        case 'server': serverModal(); break;
        case 'logout': await logout(); break;
        case 'reset-demo':
          confirmAction('체험 데이터 초기화', '이 브라우저의 체험 변경사항을 지울까요?', 'reset-demo'); break;
        case 'import': $('#import-file').click(); break;
        case 'confirm-import':
          await request('POST', '/api/import', { rows: importRows }); importRows = null; await changed('납품 일정을 가져왔습니다.'); break;
        case 'export': exportCSV(); break;
        case 'template': await template(); break;
      }
    } catch (err) { error(err); }
  });
  document.addEventListener('change', async e => {
    const el = e.target;
    try {
      if (el.id === 'date-picker' && D.dateOK(el.value)) { date = el.value; render(); }
      if (el.id === 'store-picker') { storeId = el.value; render(); }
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
        const b = { ...fd, storeId: fd.storeId || selectedStore()?.id, windowStart: D.minute(fd.windowStart), windowEnd: D.minute(fd.windowEnd),
          start: D.minute(fd.start), duration: Number(fd.duration), amount: Number(fd.amount || 0) };
        await request('POST', '/api/deliveries', b); date = b.date; await changed('납품 제안을 등록했습니다.');
      } else if (kind === 'edit') {
        const b = { ...fd, windowStart: D.minute(fd.windowStart), windowEnd: D.minute(fd.windowEnd),
          start: D.minute(fd.start), duration: Number(fd.duration), amount: Number(fd.amount || 0), revision: Number(f.dataset.revision) };
        await request('POST', '/api/deliveries/' + f.dataset.id + '/edit', b); await changed('납품 제안을 수정했습니다.');
      } else if (kind === 'layout') {
        const o = f._layout;
        o.resources.forEach((r, i) => {
          r.x = Number(f.querySelector('[data-x="' + i + '"]').value); r.y = Number(f.querySelector('[data-y="' + i + '"]').value);
        });
        await request('POST', '/api/settings', o); await changed('자원 배치도를 저장했습니다.');
      } else if (kind === 'propose') {
        await request('POST', '/api/deliveries/' + f.dataset.id + '/propose', { start: D.minute(fd.start), revision: Number(f.dataset.revision) });
        await changed('시간 변경을 제안했습니다.');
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
  let drag = null, layoutDrag = null;
  document.addEventListener('pointerdown', e => {
    const zone = e.target.closest('.layout-zone');
    if (zone && e.button === 0) {
      layoutDrag = { zone, pointer: e.pointerId }; zone.setPointerCapture(e.pointerId); return;
    }
    const el = e.target.closest('.event');
    if (!el || e.button !== 0) return;
    if (e.pointerType === 'touch' || getComputedStyle(el).position !== 'absolute') return;
    const d = view.deliveries.find(x => x.id === el.dataset.id);
    if (!d || d.locked || ['delivered', 'cancelled'].includes(d.state)) return;
    drag = { el, d, y: e.clientY, pointer: e.pointerId, scale: Number(el.dataset.scale), originalTop: parseFloat(getComputedStyle(el).top), title: el.getAttribute('title'), moved: false, target: d.start };
    el.setPointerCapture(e.pointerId);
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
    if (!drag || drag.pointer !== e.pointerId) return;
    const delta = e.clientY - drag.y;
    if (Math.abs(delta) < 6 && !drag.moved) return;
    drag.moved = true; drag.el.classList.add('dragging');
    const o = view.stores.find(x => x.id === drag.d.storeId);
    const lo = Math.max(o.open, drag.d.windowStart), hi = Math.min(o.close, drag.d.windowEnd) - drag.d.duration;
    drag.target = Math.max(lo, Math.min(hi, drag.d.start + Math.round(delta / drag.scale / 5) * 5));
    drag.el.style.setProperty('--event-top', (parseFloat(drag.originalTop) + (drag.target - drag.d.start) * drag.scale) + 'px');
    drag.el.setAttribute('title', D.time(drag.target) + ' 제안');
  });
  function finishDrag(e, cancelled) {
    if (!drag || drag.pointer !== e.pointerId) return;
    const x = drag; drag = null;
    x.el.style.removeProperty('--event-top'); x.el.classList.remove('dragging');
    if (x.title) x.el.setAttribute('title', x.title); else x.el.removeAttribute('title');
    if (x.moved) {
      lastDrag = Date.now();
      if (!cancelled && x.target !== x.d.start) propose(x.d.id, x.target);
    }
  }
  document.addEventListener('pointerup', e => { if (layoutDrag?.pointer === e.pointerId) layoutDrag = null; finishDrag(e, false); });
  document.addEventListener('pointercancel', e => { if (layoutDrag?.pointer === e.pointerId) layoutDrag = null; finishDrag(e, true); });
  window.addEventListener('storage', async e => {
    if (mode === 'demo' && e.key === 'brewslot-demo-v1' && !$('#dialog').open) {
      try { BrewDemo.reload(); await refresh(); if (page !== 'settings') render(); } catch {}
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
      const previous = lastSnapshot; await refresh();
      if (previous !== lastSnapshot) render();
    } catch { /* Keep the last view while the server is unavailable. */ }
  }, 15000);
  init().catch(error);
})();
