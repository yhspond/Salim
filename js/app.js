import { db, uid, lost } from './db.js';
import { DEFAULT_CATEGORIES, DEFAULT_UNITS, DEFAULT_LOCATIONS } from './dict.js';
import * as R from './recognize.js';
import { AI_MODELS, DEFAULT_MODEL } from './dict.js';
const loadAI = () => import('./ai.js');
import { createPlaces } from './places.js';
import { createBoxes } from './boxes.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICON = {
  chev: '<svg class="chev" viewBox="0 0 8 14"><path d="M1 1l6 6-6 6"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
};
const EMOJIS = ['🧻', '🧴', '🍽️', '🧺', '🧹', '🍚', '🧂', '💊', '💄', '📦', '🥫', '🍜', '🥤', '☕', '🍪', '🍼', '🐾', '🪥', '🧼', '🧽', '🪣', '🔋', '💡', '🧸', '👕', '👟', '👜', '🧦', '🧯', '🪴', '🎁', '🛠️'];
const SORTS = { recent: '최신순', name: '이름순', qty: '수량 적은순', exp: '유통기한순' };

const S = {
  items: [], cats: [], units: [], locs: [], brands: [],
  tab: 'stock', catFilter: null, placeFilter: null, q: '', group: localStorage.group || 'item', collapsed: new Set(JSON.parse(localStorage.collapsed || '[]')),
  sort: localStorage.sort || 'recent', view: localStorage.view || 'grid',
  catEdit: false,
};
const PL = createPlaces({
  db, uid, esc, $: (a, b) => $(a, b), $$: (a, b) => $$(a, b), loadImage: R.loadImage,
  sheet: (...a) => sheet(...a), actionSheet: (...a) => actionSheet(...a), confirmSheet: (...a) => confirmSheet(...a), toast: m => toast(m),
  countOf: (id, deep) => S.items.filter(i => deep ? PL.covers(id, i.placeId) : i.placeId === id).length,
  async onRenamed() { const ch = []; S.items.forEach(i => { if (i.placeId) { const l = PL.label(i.placeId); if (l !== i.location) { i.location = l; ch.push(i); } } }); if (ch.length) await db.putMany('items', ch); },
  async onDeleted(ids) { const ch = S.items.filter(i => ids.includes(i.placeId)); ch.forEach(i => { i.placeId = null; i.location = ''; }); if (ch.length) await db.putMany('items', ch); if (ids.includes(S.placeFilter)) S.placeFilter = null; },
});
const BX = createBoxes({
  S, PL, db, uid, esc, $, $$, makeThumb: R.makeThumb, itemThumb: i => thumbHTML(i, 'ic'), render: () => render(),
  sheet: (...a) => sheet(...a), confirmSheet: (...a) => confirmSheet(...a), toast: m => toast(m),
});
const urls = new Map();
function photoUrl(it) {
  if (!it.photo) return null;
  const k = it.id + ':' + (it.updatedAt || 0);
  if (!urls.has(k)) urls.set(k, URL.createObjectURL(it.photo));
  return urls.get(k);
}

// ---------- 초기화 ----------
async function init() {
  S.cats = await db.all('categories');
  if (!S.cats.length) {
    S.cats = DEFAULT_CATEGORIES.map((c, i) => ({ id: uid(), name: c.name, emoji: c.emoji, keywords: c.keywords, order: i }));
    await db.putMany('categories', S.cats);
  }
  S.items = await db.all('items');
  S.units = await db.meta('units', DEFAULT_UNITS);
  await PL.load(DEFAULT_LOCATIONS);
  // 예전 글자 위치 → 위치 id 연결
  const mig = S.items.filter(i => i.location && !i.placeId && PL.findByLabel(i.location));
  mig.forEach(i => { i.placeId = PL.findByLabel(i.location); i.location = PL.label(i.placeId); });
  if (mig.length) await db.putMany('items', mig);
  S.brands = await db.meta('brands', []);
  S.title = await db.meta('title', '우리집');
  S.ai = await db.meta('ai', { key: '', model: DEFAULT_MODEL, auto: false });
  sortCats();
  bind();
  render();
  if (lost.count) toast(`읽지 못한 사진이 ${lost.count}장 있어요`);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') keepUpdated();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}
// 앱을 열거나 다시 볼 때마다 새 버전을 확인하고, 준비되면 스스로 새 화면으로 바꿈
async function keepUpdated() {
  const sw = navigator.serviceWorker;
  let hadOld = !!sw.controller;
  let ready = false;
  const apply = () => { if (ready && !$('#sheetHost').children.length && document.activeElement?.id !== 'q') location.reload(); }; // 입력 중에는 미룸
  sw.addEventListener('controllerchange', () => { if (hadOld) { ready = true; apply(); } hadOld = true; });
  try {
    const reg = await sw.register('sw.js', { updateViaCache: 'none' });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { apply(); reg.update().catch(() => {}); } });
    (await sw.ready).active?.postMessage('models');
  } catch { }
}
const sortCats = () => S.cats.sort((a, b) => a.order - b.order);
const catOf = id => S.cats.find(c => c.id === id);
const isLow = it => Number(it.minQty) > 0 && Number(it.qty) <= Number(it.minQty);
const isOut = it => Number(it.qty) <= 0 && Number(it.minQty) > 0;
function daysLeft(it) {
  if (!it.expiry) return null;
  return Math.ceil((new Date(it.expiry + 'T00:00:00') - new Date(new Date().toDateString())) / 864e5);
}

function bind() {
  $$('#tabbar button').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; S.catFilter = S.tab === 'stock' ? S.catFilter : null; S.catEdit = false; render(); scrollTo(0, 0); });
  $('#fab').onclick = () => openPhotoChooser();
  $('#camInput').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) addFromPhoto(f); };
  $('#libInput').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) addFromPhoto(f); };
  $('#importInput').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importJSON(f); };
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, 2200);
}

// ---------- 렌더 ----------
function render() {
  $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  const low = S.items.filter(isLow).length;
  const bd = $('#buyBadge'); bd.hidden = !low; bd.textContent = low;
  $('#fab').hidden = !(S.tab === 'stock' || S.tab === 'buy');
  ({ stock: renderStock, buy: renderBuy, cats: renderCats, settings: renderSettings })[S.tab]();
}

function filtered() {
  let list = S.items.slice();
  if (S.catFilter) list = list.filter(i => i.categoryId === S.catFilter);
  if (S.placeFilter) list = list.filter(i => PL.covers(S.placeFilter, i.placeId));
  if (S.q) {
    const q = S.q.toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    list = list.filter(i => { const hay = [i.name, i.brand, i.location, i.memo, i.efficacy, i.barcode, catOf(i.categoryId)?.name].join(' ').toLowerCase(); return words.every(w => hay.includes(w)); });
  }
  const cmp = {
    recent: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    name: (a, b) => a.name.localeCompare(b.name, 'ko'),
    qty: (a, b) => (isLow(b) - isLow(a)) || (a.qty - b.qty),
    exp: (a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999'),
  }[S.sort];
  return list.sort(cmp);
}

function thumbHTML(it, cls = 'thumb') {
  const u = photoUrl(it);
  return `<div class="${cls}">${u ? `<img src="${u}" alt="">` : esc(catOf(it.categoryId)?.emoji || '📦')}</div>`;
}

const TITLE_SUGGESTIONS = ['우리집', '살림', '보관함', '홈 스톡', 'Home', 'Pantry'];
const mainTitle = () => S.title || '우리집';

function renderStock() {
  const cat = S.catFilter && catOf(S.catFilter);
  $('#view').innerHTML = `
    <div class="top">
      <button class="iconbtn" id="viewToggle" aria-label="보기 전환">${S.view === 'grid' ? ICON.list : ICON.grid}</button>
      <button class="iconbtn accent" id="addManual" aria-label="직접 추가">${ICON.plus}</button>
    </div>
    <h1>${cat ? esc(cat.emoji + ' ' + cat.name) : esc(mainTitle())}</h1>
    <div class="seg groupseg" id="groupSeg">${[['item', '품목'], ['cat', '카테고리'], ['loc', '위치']].map(([k, v]) => `<button data-g="${k}" class="${S.group === k ? 'on' : ''}">${v}</button>`).join('')}</div>
    ${S.group === 'loc' && PL.P.planUrl ? `<div id="homePlan">${PL.planHTML({ counts: placeCounts(), selected: S.placeFilter })}</div>` : ''}
    ${S.group === 'loc' && !PL.P.planUrl ? `<button class="planhint" id="planHint">📐 평면도를 넣으면 여기서 위치별로 물건을 찾을 수 있어요 ›</button>` : ''}
    <div class="sticky">
      <label class="search">${ICON.search}<input id="q" type="search" enterkeyhint="search" placeholder="이름·브랜드·위치·메모 검색" value="${esc(S.q)}"><button id="qClear" class="qclear" ${S.q ? '' : 'hidden'} aria-label="지우기">✕</button></label>
      ${S.placeFilter ? `<div class="chips"><button class="chip on" id="placeClear">📍 ${esc(PL.label(S.placeFilter))} ✕</button></div>` : ''}
      <div class="chips" id="catChips" ${S.group === 'item' ? '' : 'hidden'}>
        <button class="chip ${!S.catFilter ? 'on' : ''}" data-c="">전체 ${S.items.length}</button>
        ${S.cats.map(c => { const n = S.items.filter(i => i.categoryId === c.id).length; return n ? `<button class="chip ${S.catFilter === c.id ? 'on' : ''}" data-c="${c.id}">${esc(c.emoji)} ${esc(c.name)} ${n}</button>` : ''; }).join('')}
      </div>
    </div>
    <div id="results"></div>
  `;
  $('#viewToggle').onclick = () => { S.view = localStorage.view = S.view === 'grid' ? 'list' : 'grid'; render(); };
  $('#addManual').onclick = () => openItemSheet(null);
  const q = $('#q');
  // 결과 영역만 다시 그려 입력창(한글 조합)이 끊기지 않게
  q.addEventListener('input', () => { S.q = q.value; $('#qClear').hidden = !S.q; renderResults(); });
  q.addEventListener('keydown', e => { if (e.key === 'Enter') q.blur(); });
  $('#qClear').onclick = e => { e.preventDefault(); S.q = ''; q.value = ''; $('#qClear').hidden = true; renderResults(); q.focus(); };
  $$('#catChips .chip').forEach(b => b.onclick = () => { S.catFilter = b.dataset.c || null; render(); });
  $$('#groupSeg [data-g]').forEach(b => b.onclick = () => { S.group = localStorage.group = b.dataset.g; if (S.group !== 'item') S.catFilter = null; if (S.group !== 'loc') S.placeFilter = null; render(); });
  if ($('#placeClear')) $('#placeClear').onclick = () => { S.placeFilter = null; render(); };
  if ($('#planHint')) $('#planHint').onclick = () => PL.openManager(render);
  if ($('#homePlan')) PL.bindPlan($('#homePlan'), { onPin: id => { S.placeFilter = S.placeFilter === id ? null : id; render(); if (S.placeFilter) $('#results').scrollIntoView({ behavior: 'smooth' }); } });
  renderResults();
}

function renderResults() {
  const list = filtered();
  $('#results').innerHTML = `
    ${S.group === 'loc' && !S.q ? '<button class="boxadd" id="boxAdd">📦 박스 만들기</button>' : ''}
    <div class="bar"><span>${S.q ? `‘${esc(S.q)}’ 검색 결과 ` : ''}${list.length}개 물품</span><button id="sortBtn">${SORTS[S.sort]} ⇅</button></div>
    ${S.group === 'item' ? (list.length ? itemsHTML(list) : emptyHTML()) : groupsHTML(list) || emptyHTML()}`;
  BX.bind($('#results'), renderResults);
  if ($('#boxAdd')) $('#boxAdd').onclick = () => BX.openEdit(null, PL.box(S.placeFilter)?.parentId ?? S.placeFilter);
  $$('[data-grp]', $('#results')).forEach(h => h.onclick = () => {
    const k = h.dataset.grp; S.collapsed.has(k) ? S.collapsed.delete(k) : S.collapsed.add(k);
    localStorage.collapsed = JSON.stringify([...S.collapsed]); renderResults();
  });
  $('#sortBtn').onclick = () => actionSheet('정렬', Object.entries(SORTS).map(([k, v]) => ({ label: (S.sort === k ? '✓ ' : '') + v, fn: () => { S.sort = localStorage.sort = k; renderResults(); } })));
  bindItemEvents($('#results'));
}

const itemsHTML = list => S.view === 'grid' ? `<div class="grid">${list.map(cardHTML).join('')}</div>` : `<div class="list">${list.map(rowHTML).join('')}</div>`;
function placeCounts() {
  const c = {};
  for (const i of S.items) for (const id of PL.chain(i.placeId)) c[id] = (c[id] || 0) + 1;
  return c;
}
function groupsHTML(list) {
  const groups = [];
  if (S.group === 'cat') {
    for (const c of S.cats) { const its = list.filter(i => i.categoryId === c.id); if (its.length) groups.push({ key: 'c:' + c.id, title: `${c.emoji} ${c.name}`, its }); }
    const rest = list.filter(i => !catOf(i.categoryId)); if (rest.length) groups.push({ key: 'c:none', title: '미분류', its: rest });
  } else {
    // 박스 안 물건은 낱개로 풀지 않고 박스 카드 하나로 묶음 (빈 박스는 검색 중이 아닐 때만)
    const add = (key, title, its, boxes) => {
      const bx = boxes.filter(b => !S.placeFilter || PL.covers(S.placeFilter, b.id)).map(b => ({ b, its: list.filter(i => i.placeId === b.id) })).filter(x => x.its.length || !S.q);
      if (its.length || bx.length) groups.push({ key, title, its, bx, n: its.length + bx.reduce((s, x) => s + x.its.length, 0) });
    };
    for (const id of PL.ordered()) add('p:' + id, (PL.spot(id) ? '📍 ' : '🏠 ') + PL.label(id), list.filter(i => i.placeId === id), PL.boxesAt(id));
    add('p:none', '위치 미지정', list.filter(i => !i.placeId || !PL.get(i.placeId)), PL.boxesAt(null));
  }
  return groups.map(g => {
    const closed = S.collapsed.has(g.key);
    return `<section class="grp"><button class="grph" data-grp="${esc(g.key)}"><span>${esc(g.title)}</span><small>${g.n ?? g.its.length}</small><i class="${closed ? 'closed' : ''}">⌄</i></button>${closed ? '' : (g.bx || []).map(x => BX.cardHTML(x.b, x.its, itemsHTML)).join('') + (g.its.length ? itemsHTML(g.its) : '')}</section>`;
  }).join('');
}

function emptyHTML() {
  if (S.items.length) return `<div class="empty"><div class="big">🔍</div>찾는 물품이 없어요</div>`;
  return `<div class="empty"><div class="big">📷</div><b>첫 물품을 등록해보세요</b><br><br>오른쪽 아래 카메라 버튼으로 사진을 찍으면<br>이름·브랜드를 자동으로 읽어와요</div>`;
}

function flags(it) {
  const d = daysLeft(it);
  let f = '';
  if (isOut(it)) f += '<span class="flag out">없음</span>';
  else if (isLow(it)) f += '<span class="flag low">부족</span>';
  if (d !== null && d <= 30) f += `<span class="flag exp">${d < 0 ? '기한지남' : 'D-' + d}</span>`;
  return f;
}

function cardHTML(it) {
  const st = isOut(it) ? 'out' : isLow(it) ? 'low' : '';
  return `<div class="card ${st}" data-id="${it.id}">
    ${flags(it)}
    <button class="open" style="width:100%">${thumbHTML(it)}<div class="name">${esc(it.name)}</div><div class="brand">${esc(it.brand || '')}</div></button>
    ${PL.box(it.placeId) && S.group !== 'loc' && !hideQty(it) ? `<div class="boxline">${esc(it.location)}</div>` : ''}
    ${hideQty(it) ? `<div class="tagline">${esc([catOf(it.categoryId)?.name, it.location].filter(Boolean).join(' · '))}</div>`
      : `<div class="stepper"><button data-d="-1" aria-label="빼기">−</button><div class="qty"><b>${fmtQty(it.qty)}</b><small>${esc(it.unit || '')}</small></div><button data-d="1" aria-label="더하기">+</button></div>`}
  </div>`;
}
function rowHTML(it) {
  const c = catOf(it.categoryId);
  const st = isOut(it) ? ' · <span style="color:var(--danger)">없음</span>' : isLow(it) ? ' · <span style="color:var(--warn)">부족</span>' : '';
  return `<div class="row" data-id="${it.id}">
    <button class="open" style="display:flex;gap:12px;align-items:center;flex:1;min-width:0;text-align:left">${thumbHTML(it, 'ic')}<div class="tx"><b>${esc(it.name)}</b><small>${esc([it.brand, c?.name, it.location].filter(Boolean).join(' · '))}${st}</small></div></button>
    ${hideQty(it) ? '' : `<div class="mini"><button data-d="-1">−</button><b style="min-width:42px;text-align:center">${fmtQty(it.qty)}<small style="font-weight:400;color:var(--sub);font-size:12px"> ${esc(it.unit || '')}</small></b><button data-d="1">+</button></div>`}
  </div>`;
}
// 최소 수량이 없는(재고 추적 안 하는) 1개짜리 물건은 수량을 숨김 (예: 옷, 가전)
const hideQty = it => !(Number(it.minQty) > 0) && Number(it.qty) <= 1;
const fmtQty = n => Number.isInteger(+n) ? +n : (+n).toFixed(1);

function bindItemEvents(root = document) {
  $$('[data-id]', root).forEach(el => {
    const id = el.dataset.id;
    el.querySelector('.open')?.addEventListener('click', () => openItemSheet(S.items.find(i => i.id === id)));
    el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => changeQty(id, +b.dataset.d));
    el.querySelector('.restock')?.addEventListener('click', () => restock(id));
  });
}

async function changeQty(id, d) {
  const it = S.items.find(i => i.id === id);
  it.qty = Math.max(0, +(Number(it.qty) + d).toFixed(2));
  it.updatedAt = Date.now();
  await db.put('items', it);
  if (S.tab === 'stock' && $('#results')) { renderResults(); const low = S.items.filter(isLow).length; $('#buyBadge').hidden = !low; $('#buyBadge').textContent = low; }
  else render();
}

// ---------- 장보기 ----------
function renderBuy() {
  const list = S.items.filter(isLow).sort((a, b) => (a.qty - a.minQty) - (b.qty - b.minQty));
  const soon = S.items.filter(i => { const d = daysLeft(i); return d !== null && d <= 14; }).sort((a, b) => a.expiry.localeCompare(b.expiry));
  $('#view').innerHTML = `
    <div class="top"></div>
    <h1>장보기</h1>
    <div class="subtitle">최소 수량 이하로 떨어진 물품이 자동으로 모여요</div>
    ${list.length ? `<div class="list">${list.map(it => `
      <div class="row" data-id="${it.id}">
        <button class="open" style="display:flex;gap:12px;align-items:center;flex:1;min-width:0;text-align:left">${thumbHTML(it, 'ic')}<div class="tx"><b>${esc(it.name)}</b><small>남은 ${fmtQty(it.qty)}${esc(it.unit)} · 기준 ${fmtQty(it.minQty)}${esc(it.unit)}</small></div></button>
        <button class="buybtn restock">샀어요</button>
      </div>`).join('')}</div>
      <div class="section-f">‘샀어요’를 누르면 구매 수량을 입력해 재고에 더해요.</div>`
    : `<div class="empty"><div class="big">✅</div>부족한 물품이 없어요<br><small>물품마다 ‘최소 수량’을 정하면 여기에 자동으로 떠요</small></div>`}
    ${soon.length ? `<div class="section-h">유통기한 임박 (14일 이내)</div><div class="list">${soon.map(it => `
      <div class="row" data-id="${it.id}"><button class="open" style="display:flex;gap:12px;align-items:center;flex:1;min-width:0;text-align:left">${thumbHTML(it, 'ic')}<div class="tx"><b>${esc(it.name)}</b><small>${esc(it.expiry)}</small></div></button><span class="pill" style="background:#EFE7FB;color:#7A4CC2">${daysLeft(it) < 0 ? '기한지남' : 'D-' + daysLeft(it)}</span></div>`).join('')}</div>` : ''}
  `;
  bindItemEvents();
}

function restock(id) {
  const it = S.items.find(i => i.id === id);
  const def = Math.max(1, Math.ceil(Number(it.minQty) * 2 - Number(it.qty))) || 1;
  const body = `<div class="hero">${thumbHTML(it, 'ph')}<div class="status"><b>${esc(it.name)}</b><br>현재 ${fmtQty(it.qty)}${esc(it.unit)}</div></div>
    <div class="form"><div class="field"><label>구매 수량</label><div class="stepper"><button data-s="-1">−</button><input id="rq" type="number" inputmode="decimal" value="${def}"><button data-s="1">+</button></div></div></div>
    <button class="btn" id="rqOk">재고에 더하기</button>`;
  const sh = sheet('구매 완료', body);
  $$('[data-s]', sh.el).forEach(b => b.onclick = () => { const i = $('#rq', sh.el); i.value = Math.max(0, +i.value + +b.dataset.s); });
  $('#rqOk', sh.el).onclick = async () => {
    it.qty = +it.qty + Math.max(0, +$('#rq', sh.el).value || 0); it.updatedAt = Date.now(); it.purchasedAt = today();
    await db.put('items', it); sh.close(); render(); toast(`${it.name} ${fmtQty(it.qty)}${it.unit}`);
  };
}

// ---------- 카테고리 ----------
function renderCats() {
  $('#view').innerHTML = `
    <div class="top"><button class="textbtn" id="catEditBtn">${S.catEdit ? '완료' : '편집'}</button><button class="iconbtn accent" id="catAdd" aria-label="카테고리 추가">${ICON.plus}</button></div>
    <h1>카테고리</h1>
    <div class="subtitle">${S.cats.length}개의 카테고리 · ${S.items.length}개 물품</div>
    <div class="list">${S.cats.map((c, i) => {
      const its = S.items.filter(x => x.categoryId === c.id);
      const withPhoto = its.find(x => x.photo);
      const ic = withPhoto ? `<div class="ic"><img src="${photoUrl(withPhoto)}" alt=""></div>` : `<div class="ic">${esc(c.emoji)}</div>`;
      const low = its.filter(isLow).length;
      return `<div class="row" data-cat="${c.id}">
        <button class="go" style="display:flex;gap:12px;align-items:center;flex:1;min-width:0;text-align:left">${ic}<div class="tx"><b>${withPhoto ? esc(c.emoji) + " " : ""}${esc(c.name)}</b>${low ? `<small style="color:var(--warn)">부족 ${low}</small>` : ''}</div></button>
        ${S.catEdit ? `<div class="mini"><button data-mv="-1" ${i === 0 ? 'disabled style="opacity:.3"' : ''}>↑</button><button data-mv="1" ${i === S.cats.length - 1 ? 'disabled style="opacity:.3"' : ''}>↓</button></div>`
          : `<span class="end">${its.length} ${ICON.chev}</span>`}
      </div>`;
    }).join('')}</div>
    <div class="section-f">${S.catEdit ? '카테고리를 누르면 이름·아이콘·인식 키워드를 수정하거나 삭제할 수 있어요.' : '‘편집’에서 순서 변경, 이름 수정, 삭제가 가능해요.'}</div>
  `;
  $('#catEditBtn').onclick = () => { S.catEdit = !S.catEdit; render(); };
  $('#catAdd').onclick = () => openCatSheet(null);
  $$('[data-cat]').forEach(r => {
    const c = catOf(r.dataset.cat);
    r.querySelector('.go').onclick = () => { if (S.catEdit) openCatSheet(c); else { S.tab = 'stock'; S.catFilter = c.id; S.q = ''; render(); scrollTo(0, 0); } };
    r.querySelectorAll('[data-mv]').forEach(b => b.onclick = async () => {
      const i = S.cats.indexOf(c), j = i + +b.dataset.mv;
      if (j < 0 || j >= S.cats.length) return;
      [S.cats[i], S.cats[j]] = [S.cats[j], S.cats[i]];
      S.cats.forEach((x, k) => x.order = k);
      await db.putMany('categories', S.cats); render();
    });
  });
}

function openCatSheet(cat) {
  const c = cat ? { ...cat } : { id: uid(), name: '', emoji: '📦', keywords: [], order: S.cats.length };
  const n = S.items.filter(i => i.categoryId === c.id).length;
  const body = `
    <div class="form">
      <div class="field"><label>이름</label><input id="cName" value="${esc(c.name)}" placeholder="예: 반려동물"></div>
    </div>
    <div class="section-h">아이콘</div>
    <div class="form"><div class="emojis">${EMOJIS.map(e => `<button class="${e === c.emoji ? 'on' : ''}" data-e="${e}">${e}</button>`).join('')}</div></div>
    <div class="section-h">자동 분류 키워드</div>
    <div class="form"><div class="field"><textarea id="cKw" placeholder="쉼표로 구분 (예: 사료, 간식, 모래)">${esc((c.keywords || []).join(', '))}</textarea></div></div>
    <div class="section-f">사진에서 이 단어가 읽히면 이 카테고리를 먼저 추천해요.</div>
    <button class="btn" id="cSave">${cat ? '저장' : '추가'}</button>
    ${cat ? `<button class="btn danger" id="cDel">카테고리 삭제${n ? ` (물품 ${n}개는 ‘기타’로 이동)` : ''}</button>` : ''}
  `;
  const sh = sheet(cat ? '카테고리 수정' : '새 카테고리', body);
  $$('[data-e]', sh.el).forEach(b => b.onclick = () => { c.emoji = b.dataset.e; $$('[data-e]', sh.el).forEach(x => x.classList.toggle('on', x === b)); });
  $('#cSave', sh.el).onclick = async () => {
    c.name = $('#cName', sh.el).value.trim();
    if (!c.name) return toast('이름을 입력해주세요');
    c.keywords = $('#cKw', sh.el).value.split(/[,，\n]/).map(s => s.trim()).filter(Boolean);
    await db.put('categories', c);
    const i = S.cats.findIndex(x => x.id === c.id);
    if (i >= 0) S.cats[i] = c; else S.cats.push(c);
    sh.close(); render();
  };
  if (cat) $('#cDel', sh.el).onclick = () => confirmSheet(`‘${c.name}’을(를) 삭제할까요?`, '삭제', async () => {
    let etc = S.cats.find(x => x.name === '기타' && x.id !== c.id);
    if (!etc) { etc = { id: uid(), name: '기타', emoji: '📦', keywords: [], order: S.cats.length }; S.cats.push(etc); await db.put('categories', etc); }
    const moved = S.items.filter(i => i.categoryId === c.id);
    moved.forEach(i => { i.categoryId = etc.id; });
    await db.putMany('items', moved);
    await db.del('categories', c.id);
    S.cats = S.cats.filter(x => x.id !== c.id);
    sh.close(); render();
  });
}

// ---------- 설정 ----------
async function renderSettings() {
  let est = '';
  try { const e = await navigator.storage.estimate(); est = `${(e.usage / 1048576).toFixed(1)}MB 사용 중`; } catch { }
  let persisted = false;
  try { persisted = await navigator.storage.persisted(); } catch { }
  const lastBackup = localStorage.lastBackup ? new Date(+localStorage.lastBackup).toLocaleDateString('ko-KR') : '없음';
  $('#view').innerHTML = `
    <div class="top"></div>
    <h1>설정</h1>
    <div class="section-h">개인정보</div>
    <div class="list">
      <div class="kv"><span>🔒 데이터 위치</span><b>이 아이폰에만</b></div>
      <div class="kv" style="border-top:.5px solid var(--line)"><span>외부 서버 전송</span><b>차단됨</b></div>
      <div class="kv" style="border-top:.5px solid var(--line)"><span>사진 인식</span><b>기기 내부 처리</b></div>
      <div class="kv" style="border-top:.5px solid var(--line)"><span>저장공간</span><span>${esc(est)}${persisted ? ' · 보존됨' : ''}</span></div>
    </div>
    <div class="section-f">사진·물품 정보는 아이폰 안(앱 저장소)에만 저장되고, 앱은 보안 정책으로 다른 서버와 통신이 막혀 있어요. 인식 모델도 앱 안에 포함돼 있어 오프라인에서도 동작해요.</div>

    <div class="section-h">화면</div>
    <div class="list"><button class="row plain" id="sTitle"><div class="tx"><b>메인 제목</b><small>${esc(mainTitle())}</small></div><span class="end">${ICON.chev}</span></button></div>

    <div class="section-h">AI 인식 (선택)</div>
    <div class="list">
      <button class="row plain" id="sAI"><div class="tx"><b>✨ Claude AI 인식</b><small>${S.ai.key ? `켜짐 · ${esc(AI_MODELS.find(m => m.id === S.ai.model)?.label || '')}${S.ai.auto ? ' · 자동 분석' : ' · 버튼 누를 때만'}` : '꺼짐 · API 키를 넣으면 켜져요'}</small></div><span class="end">${ICON.chev}</span></button>
    </div>
    <div class="section-f">켜면 <b>AI 분석할 때 그 사진 1장만</b> Anthropic(Claude)으로 전송돼요. 그 외 데이터는 계속 기기 밖으로 나가지 않아요.</div>

    <div class="section-h">관리</div>
    <div class="list">
      <button class="row plain" id="sLoc"><div class="tx"><b>보관 위치 · 평면도</b><small>${PL.P.planUrl ? '평면도 있음 · ' : ''}방 ${PL.P.rooms.length}개 · 세부 위치 ${PL.P.spots.length}개</small></div><span class="end">${ICON.chev}</span></button>
      <button class="row plain" id="sUnit"><div class="tx"><b>단위</b><small>${esc(S.units.join(', '))}</small></div><span class="end">${ICON.chev}</span></button>
      <button class="row plain" id="sOcr"><div class="tx"><b>사진 인식 준비</b><small>인식 모델을 미리 불러와 첫 인식을 빠르게</small></div><span class="end" id="ocrState">${ICON.chev}</span></button>
    </div>

    <div class="section-h">백업 · 내보내기</div>
    <div class="list">
      <button class="row plain" id="sBackup"><div class="tx"><b>전체 백업 (JSON)</b><small>사진 포함 · 마지막 백업: ${lastBackup}</small></div><span class="end">${ICON.chev}</span></button>
      <button class="row plain" id="sRestore"><div class="tx"><b>백업에서 복원</b><small>JSON 파일 불러오기</small></div><span class="end">${ICON.chev}</span></button>
      <button class="row plain" id="sCsv"><div class="tx"><b>CSV 내보내기</b><small>노션 ‘살림’ DB로 가져오기용</small></div><span class="end">${ICON.chev}</span></button>
    </div>
    <div class="section-f">파일은 ‘파일’ 앱에 저장돼요. 아이폰을 바꾸거나 앱을 지우면 데이터가 사라지니 가끔 백업해두세요.<br>노션 자동 연동은 다음 단계에서 정하기로 해요.</div>

    <div class="section-h">초기화</div>
    <div class="list"><button class="row plain" id="sWipe"><div class="tx"><b style="color:var(--danger)">모든 데이터 삭제</b></div></button></div>
    <div class="section-f" style="text-align:center;margin-top:24px">살림창고 v1.0</div>
  `;
  $('#sAI').onclick = openAISheet;
  $('#sTitle').onclick = () => {
    const sh = sheet('메인 제목', `<div class="form"><div class="field"><input id="tIn" value="${esc(mainTitle())}" maxlength="12" style="text-align:left"></div></div>
      <div class="section-h">추천</div><div class="chipwrap">${TITLE_SUGGESTIONS.map(t => `<button class="chip" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <button class="btn" id="tSave">저장</button>`);
    $$('[data-t]', sh.el).forEach(b => b.onclick = () => { $('#tIn', sh.el).value = b.dataset.t; });
    $('#tSave', sh.el).onclick = async () => { S.title = $('#tIn', sh.el).value.trim() || '우리집'; await db.setMeta('title', S.title); sh.close(); render(); };
  };
  $('#sLoc').onclick = () => PL.openManager(render);
  $('#sUnit').onclick = () => editListSheet('단위', S.units, async v => { S.units = v; await db.setMeta('units', v); render(); });
  $('#sOcr').onclick = async () => {
    const st = $('#ocrState');
    st.innerHTML = '<div class="spinner"></div>';
    try { await R.getOCR(); st.textContent = '준비 완료 ✓'; } catch (e) { st.textContent = '실패'; console.error(e); }
  };
  $('#sBackup').onclick = exportJSON;
  $('#sRestore').onclick = () => $('#importInput').click();
  $('#sCsv').onclick = exportCSV;
  $('#sWipe').onclick = () => confirmSheet('모든 물품과 카테고리를 삭제할까요? 되돌릴 수 없어요.', '모두 삭제', async () => {
    await db.clear('items'); await db.clear('categories'); await db.clear('meta');
    location.reload();
  });
}

function openAISheet() {
  const a = { ...S.ai };
  const body = `
    <div class="form">
      <div class="field"><label>API 키</label><input id="aiKey" type="password" autocomplete="off" placeholder="sk-ant-..." value="${esc(a.key)}"></div>
    </div>
    <div class="section-f">키는 이 아이폰에만 저장돼요. 백업(JSON) 파일에도 포함되지 않아요.</div>
    <div class="section-h">모델</div>
    <div class="list">${AI_MODELS.map(m => `<button class="row plain" data-m="${m.id}"><div class="tx"><b>${m.label}</b><small>${m.desc}</small></div><span class="end" style="color:var(--accent);font-size:20px">${a.model === m.id ? '✓' : ''}</span></button>`).join('')}</div>
    <div class="section-f">비용은 사진 1장 기준 대략치예요 (Console에서 실제 사용량 확인 가능).</div>
    <div class="section-h">분석 시점</div>
    <div class="list">
      <button class="row plain" data-auto="0"><div class="tx"><b>버튼 누를 때만</b><small>사진 찍은 뒤 ‘AI로 분석’을 눌러야 전송</small></div><span class="end" style="color:var(--accent);font-size:20px">${!a.auto ? '✓' : ''}</span></button>
      <button class="row plain" data-auto="1"><div class="tx"><b>사진 찍으면 바로</b><small>찍을 때마다 자동으로 전송·분석</small></div><span class="end" style="color:var(--accent);font-size:20px">${a.auto ? '✓' : ''}</span></button>
    </div>
    <button class="btn" id="aiSave">저장</button>
    ${a.key ? '<button class="btn danger" id="aiOff">AI 인식 끄기 (키 삭제)</button>' : ''}
  `;
  const sh = sheet('Claude AI 인식', body);
  const mark = () => {
    $$('[data-m]', sh.el).forEach(b => $('.end', b).textContent = b.dataset.m === a.model ? '✓' : '');
    $$('[data-auto]', sh.el).forEach(b => $('.end', b).textContent = (b.dataset.auto === '1') === a.auto ? '✓' : '');
  };
  $$('[data-m]', sh.el).forEach(b => b.onclick = () => { a.model = b.dataset.m; mark(); });
  $$('[data-auto]', sh.el).forEach(b => b.onclick = () => { a.auto = b.dataset.auto === '1'; mark(); });
  $('#aiSave', sh.el).onclick = async () => {
    a.key = $('#aiKey', sh.el).value.trim();
    if (a.key && !a.key.startsWith('sk-ant-')) return toast('API 키는 sk-ant- 로 시작해요');
    S.ai = a; await db.setMeta('ai', a); sh.close(); render(); toast(a.key ? 'AI 인식이 켜졌어요' : '저장됨');
  };
  if (a.key) $('#aiOff', sh.el).onclick = async () => { S.ai = { ...a, key: '' }; await db.setMeta('ai', S.ai); sh.close(); render(); toast('AI 인식을 껐어요'); };
}

function editListSheet(title, arr, onSave) {
  let list = arr.slice();
  const draw = () => `<div class="form">${list.map((v, i) => `<div class="field"><input data-i="${i}" value="${esc(v)}" style="text-align:left"><button data-x="${i}" style="color:var(--danger);font-size:22px;padding:0 4px">⊖</button></div>`).join('')}
    <div class="field"><input id="newV" placeholder="새 항목 추가" style="text-align:left"><button id="addV" style="color:var(--accent);font-size:22px;padding:0 4px">⊕</button></div></div>
    <button class="btn" id="lSave">저장</button>`;
  const sh = sheet(title, draw());
  const wire = () => {
    $$('[data-i]', sh.el).forEach(inp => inp.oninput = () => list[+inp.dataset.i] = inp.value);
    $$('[data-x]', sh.el).forEach(b => b.onclick = () => { list.splice(+b.dataset.x, 1); sh.setBody(draw()); wire(); });
    $('#addV', sh.el).onclick = () => { const v = $('#newV', sh.el).value.trim(); if (v) { list.push(v); sh.setBody(draw()); wire(); $('#newV', sh.el).focus(); } };
    $('#newV', sh.el).onkeydown = e => { if (e.key === 'Enter') $('#addV', sh.el).click(); };
    $('#lSave', sh.el).onclick = async () => { await onSave(list.map(s => s.trim()).filter(Boolean)); sh.close(); };
  };
  wire();
}

// ---------- 사진으로 추가 ----------
function openPhotoChooser() {
  actionSheet('물품 추가', [
    { label: '📷 사진 찍기', fn: () => $('#camInput').click() },
    { label: '🖼️ 앨범에서 선택', fn: () => $('#libInput').click() },
    { label: '✏️ 직접 입력', fn: () => openItemSheet(null) },
  ]);
}

async function addFromPhoto(file) {
  const thumb = await R.makeThumb(file);
  const draft = { id: uid(), placeId: S.placeFilter || null, name: '', brand: '', categoryId: null, qty: 1, unit: '개', minQty: 1, location: '', expiry: '', memo: '', photo: thumb, barcode: '' };
  const sh = openItemSheet(draft, { isNew: true, recognizing: true, file });

  // 1) 바코드: 이미 등록한 물품이면 바로 재고 추가 제안
  const code = await R.readBarcode(file);
  if (code) {
    draft.barcode = code;
    const known = S.items.find(i => i.barcode === code);
    if (known && sh.alive()) {
      sh.close();
      actionSheet(`이미 등록된 물품이에요\n${known.name}${known.brand ? ' · ' + known.brand : ''}`, [
        { label: `재고 +1 ${known.unit} (현재 ${fmtQty(known.qty)})`, fn: () => changeQty(known.id, 1).then(() => toast(`${known.name} +1`)) },
        { label: '수량 직접 입력', fn: () => restock(known.id) },
        { label: '상세 보기', fn: () => openItemSheet(known) },
      ]);
      return;
    }
  }
  // 2) AI 자동 분석이 켜져 있으면 Claude로 (실패하면 기기 내 글자 인식으로)
  if (S.ai.key && S.ai.auto) {
    if (code && sh.alive()) sh.setBarcode(code);
    if (await sh.runAI()) return;
    if (!sh.alive()) return;
  }
  // 3) 글자 인식 (기기 내부)
  try {
    sh.setStatus('글자를 읽는 중…');
    const res = await R.readText(file, m => {
      if (m.status === 'recognizing text') sh.setStatus(`글자를 읽는 중… ${Math.round(m.progress * 100)}%`);
      else if (/load|initializ/.test(m.status)) sh.setStatus('인식 모델 준비 중… (처음 한 번만)');
    });
    const a = R.analyze(res, { knownBrands: S.brands, categories: S.cats });
    if (!sh.alive()) return;
    sh.applyRecognition(a, code);
  } catch (e) {
    console.error(e);
    if (sh.alive()) sh.applyRecognition(null, code);
  }
}

// 의약품 전용 항목
const MED = [['efficacy', '효능·효과'], ['dosage', '복용방법'], ['caution', '주의사항']];
const isMedCat = id => /의약|약품|상비약|영양제|^약/.test(catOf(id)?.name || '');
function openItemSheet(item, opts = {}) {
  const isNew = opts.isNew || !item;
  const it = item ? { ...item } : { id: uid(), placeId: S.placeFilter || null, name: '', brand: '', categoryId: S.catFilter || null, qty: 1, unit: '개', minQty: 1, location: '', expiry: '', memo: '', photo: null, barcode: '' };
  let fillTarget = 'name';
  let srcFile = opts.file || null;
  let backFile = null; // 의약품 뒷면: 분석에만 쓰고 저장하지 않음
  const units = S.units.includes(it.unit) || !it.unit ? S.units : [...S.units, it.unit];
  const ph = it.photo ? `<img src="${URL.createObjectURL(it.photo)}" alt="">` : esc(catOf(it.categoryId)?.emoji || '📷');
  const body = `
    <div class="hero">
      <button class="ph" id="phBtn">${ph}${opts.recognizing ? '<div class="shade"><div class="spinner"></div></div>' : ''}</button>
      <div class="status" id="recStatus">${opts.recognizing ? '<b>사진 분석 중</b><br>바코드 확인 중…' : it.photo ? '사진을 누르면 다시 찍을 수 있어요' : '사진을 눌러 추가할 수 있어요'}</div>
    </div>
    ${S.ai.key ? `<button class="aibtn" id="aiBtn" ${it.photo ? '' : 'hidden'}>✨ AI로 분석 <small>${esc(AI_MODELS.find(m => m.id === S.ai.model)?.label || '')}</small></button><div id="newCatSug"></div>` : ''}
    <div id="ocrBox" hidden>
      <div class="picker" style="padding:8px 0 4px"><div class="lbl"><span>인식된 글자 — 눌러서 채우기</span><span class="seg"><button data-t="name" class="on">이름</button><button data-t="brand">브랜드</button></span></div><div class="chipwrap ocrchips" id="ocrChips"></div></div>
    </div>
    <div class="form">
      <div class="field"><label>이름</label><input id="fName" value="${esc(it.name)}" placeholder="예: 주방세제" autocomplete="off"></div>
      <div class="field"><label>브랜드</label><input id="fBrand" value="${esc(it.brand)}" placeholder="선택" list="brandList" autocomplete="off"><datalist id="brandList">${S.brands.map(b => `<option value="${esc(b)}">`).join('')}</datalist></div>
    </div>
    <div class="tip">💡 글자칸을 길게 눌러 <b>‘텍스트 스캔’</b>을 쓰면 아이폰 자체 인식(기기 내 처리)으로 바로 입력할 수 있어요.</div>

    <div class="section-h">카테고리</div>
    <div class="form"><div class="picker"><div class="chipwrap" id="fCat">${S.cats.map(c => `<button class="chip ${it.categoryId === c.id ? 'on' : ''}" data-v="${c.id}">${esc(c.emoji)} ${esc(c.name)}</button>`).join('')}<button class="chip" data-newcat style="background:none;border:1px dashed #c9c9ce">＋ 새 카테고리</button></div></div></div>

    <div class="section-h">수량</div>
    <div class="form">
      <div class="field"><label>현재 수량</label><div class="stepper"><button data-s="fQty" data-d="-1">−</button><input id="fQty" type="number" inputmode="decimal" value="${fmtQty(it.qty)}"><button data-s="fQty" data-d="1">+</button></div></div>
      <div class="picker"><div class="lbl">단위</div><div class="chipwrap" id="fUnit">${units.map(u => `<button class="chip ${it.unit === u ? 'on' : ''}" data-v="${esc(u)}">${esc(u)}</button>`).join('')}</div></div>
      <div class="field"><label>최소 수량</label><div class="stepper"><button data-s="fMin" data-d="-1">−</button><input id="fMin" type="number" inputmode="decimal" value="${fmtQty(it.minQty)}"><button data-s="fMin" data-d="1">+</button></div></div>
    </div>
    <div class="section-f">현재 수량이 최소 수량 이하가 되면 ‘장보기’에 자동으로 올라가요. (0이면 알림 없음)</div>

    <div class="section-h">세부 정보</div>
    <div class="form">
      ${PL.pickerHTML(it.placeId)}
      <div class="field"><label>유통기한</label><input id="fExp" type="date" value="${esc(it.expiry)}"></div>
      <div class="field"><label>바코드</label><input id="fCode" value="${esc(it.barcode)}" placeholder="자동 인식" inputmode="numeric"></div>
      <div class="field"><textarea id="fMemo" rows="2" placeholder="메모 (구매처, 가격 등)">${esc(it.memo)}</textarea></div>
    </div>
    <div id="medBox" hidden>
      <div class="section-h">약 정보</div>
      ${S.ai.key ? '<button class="aibtn" id="backBtn" style="margin:0 0 10px">📷 뒷면도 찍어서 함께 분석</button>' : ''}
      <div class="form">${MED.map(([k, l]) => `<div class="field med"><label>${l}</label><textarea data-med="${k}" rows="1" placeholder="직접 입력하거나 AI로 분석">${esc(it[k] || '')}</textarea></div>`).join('')}</div>
      <div class="section-f">AI가 채운 내용은 틀릴 수 있어요. 복용 전에 포장·설명서나 약사에게 꼭 확인하세요.</div>
    </div>
    <button class="btn" id="fSave">${isNew ? '저장' : '변경사항 저장'}</button>
    ${!isNew ? '<button class="btn danger" id="fDel">물품 삭제</button>' : ''}
  `;
  const sh = sheet(isNew ? '새 물품' : '물품 정보', body);
  const el = sh.el;
  let alive = true;
  sh.onClose = () => { alive = false; };

  const memoEl = $('#fMemo', el);
  const areas = $$('textarea', el);
  const grow = () => areas.forEach(t => { t.style.height = 'auto'; if (t.scrollHeight) t.style.height = t.scrollHeight + 'px'; });
  areas.forEach(t => t.addEventListener('input', grow));
  const medIn = k => $(`[data-med="${k}"]`, el);
  const showMed = () => { $('#medBox', el).hidden = !isMedCat(it.categoryId) && !MED.some(([k]) => medIn(k).value.trim()); grow(); };
  requestAnimationFrame(showMed);
  const single = (boxId, key, allowNone = true) => {
    $$(`#${boxId} [data-v]`, el).forEach(b => b.onclick = () => {
      const on = it[key] === b.dataset.v && allowNone;
      it[key] = on ? '' : b.dataset.v;
      $$(`#${boxId} [data-v]`, el).forEach(x => x.classList.toggle('on', x.dataset.v === it[key]));
      if (key === 'categoryId') showMed();
    });
  };
  single('fCat', 'categoryId', false); single('fUnit', 'unit', false);
  PL.bindPicker(el, () => it.placeId || null, v => { it.placeId = v; });
  $('#fCat', el)._pick = v => { it.categoryId = v; };
  $('[data-newcat]', el).onclick = () => openCatSheet(null);
  $$('[data-s]', el).forEach(b => b.onclick = () => { const i = $('#' + b.dataset.s, el); i.value = fmtQty(Math.max(0, (+i.value || 0) + +b.dataset.d)); });
  $$('.seg button', el).forEach(b => b.onclick = () => { fillTarget = b.dataset.t; $$('.seg button', el).forEach(x => x.classList.toggle('on', x === b)); });
  $('#phBtn', el).onclick = () => {
    actionSheet('사진', [
      { label: '📷 다시 찍기', fn: () => pickPhoto(true) },
      { label: '🖼️ 앨범에서 선택', fn: () => pickPhoto(false) },
      ...(it.photo ? [{ label: '사진 삭제', fn: () => { it.photo = null; $('#phBtn', el).innerHTML = '📷'; } }] : []),
    ]);
  };
  function pickPhoto(cam) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; if (cam) inp.capture = 'environment';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      it.photo = await R.makeThumb(f); srcFile = f;
      if ($('#aiBtn', el)) $('#aiBtn', el).hidden = false;
      $('#phBtn', el).innerHTML = `<img src="${URL.createObjectURL(it.photo)}" alt="">`;
    };
    inp.click();
  }

  if ($('#backBtn', el)) $('#backBtn', el).onclick = () => {
    if (!srcFile && !it.photo) return toast('앞면 사진을 먼저 찍어주세요');
    const pick = cam => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; if (cam) inp.capture = 'environment';
      inp.onchange = () => { if (inp.files[0]) { backFile = inp.files[0]; runAI({ medOnly: true }); } };
      inp.click();
    };
    actionSheet('유통기한·복용법이 적힌 면을 찍어주세요', [{ label: '📷 뒷면 찍기', fn: () => pick(true) }, { label: '🖼️ 앨범에서 선택', fn: () => pick(false) }]);
  };

  $('#fSave', el).onclick = async () => {
    it.name = $('#fName', el).value.trim();
    it.brand = $('#fBrand', el).value.trim();
    if (!it.name) { $('#fName', el).focus(); return toast('이름을 입력해주세요'); }
    if (!it.categoryId) return toast('카테고리를 선택해주세요');
    it.qty = Math.max(0, +$('#fQty', el).value || 0);
    it.minQty = Math.max(0, +$('#fMin', el).value || 0);
    it.expiry = $('#fExp', el).value;
    it.barcode = $('#fCode', el).value.trim();
    it.memo = $('#fMemo', el).value.trim();
    MED.forEach(([k]) => { it[k] = medIn(k).value.trim(); });
    it.location = it.placeId ? PL.label(it.placeId) : '';
    it.updatedAt = Date.now();
    if (isNew) { it.createdAt = Date.now(); it.purchasedAt = today(); }
    await db.put('items', it);
    const i = S.items.findIndex(x => x.id === it.id);
    if (i >= 0) S.items[i] = it; else S.items.push(it);
    if (it.brand && !S.brands.includes(it.brand)) { S.brands.push(it.brand); await db.setMeta('brands', S.brands); }
    // 사용자가 고른 카테고리를 이름 키워드로 학습
    const cat = catOf(it.categoryId);
    const kw = it.name.split(/\s+/).filter(w => w.length >= 2).slice(-1)[0];
    if (cat && kw && !cat.keywords.includes(kw)) { cat.keywords.push(kw); await db.put('categories', cat); }
    sh.close(); render(); toast(isNew ? `‘${it.name}’ 저장됨` : '저장됨');
  };
  if (!isNew) $('#fDel', el).onclick = () => confirmSheet(`‘${it.name}’을(를) 삭제할까요?`, '삭제', async () => {
    await db.del('items', it.id); S.items = S.items.filter(x => x.id !== it.id); sh.close(); render();
  });

  // medOnly: 뒷면을 더한 분석. 이미 입력된 이름·메모 등은 두고 약 정보와 빈 칸만 채움
  async function runAI({ medOnly = false } = {}) {
    const src = srcFile || it.photo;
    if (!src) return false;
    const btn = $('#aiBtn', el), st = $('#recStatus', el), bk = $('#backBtn', el);
    if (bk) { bk.disabled = true; if (backFile) bk.innerHTML = '<div class="spinner" style="width:18px;height:18px"></div> 앞·뒷면을 함께 분석 중…'; }
    const bkDone = t => { if (bk) { bk.disabled = false; bk.textContent = t; } };
    if (btn) { btn.disabled = true; btn.innerHTML = '<div class="spinner" style="width:18px;height:18px"></div> AI가 분석 중…'; }
    if (st) st.innerHTML = '<b>AI 분석 중</b><br>사진 ' + (backFile ? 2 : 1) + '장을 Claude로 보냈어요';
    try {
      const { analyzeWithClaude } = await loadAI();
      const out = await analyzeWithClaude(src, { apiKey: S.ai.key, model: S.ai.model, categories: S.cats, units: S.units, back: backFile });
      if (!alive) return true;
      $('.shade', el)?.remove();
      const empty = i => !medOnly || !i.value.trim();
      if (empty($('#fName', el))) $('#fName', el).value = out.name;
      if (out.brand && empty($('#fBrand', el))) $('#fBrand', el).value = out.brand;
      const cat = S.cats.find(c => c.name === out.category);
      if (cat && !medOnly) { it.categoryId = ''; $(`#fCat [data-v="${cat.id}"]`, el)?.click(); }
      if (out.unit && !medOnly) $(`#fUnit [data-v="${CSS.escape(out.unit)}"]`, el)?.click();
      if (isNew && !medOnly && out.quantity > 0) $('#fQty', el).value = out.quantity;
      const memo = [out.detail, out.size, out.note].filter(Boolean).join(' · ');
      if (memo && empty(memoEl)) { memoEl.value = memo; grow(); }
      if (medOnly && /다른 제품/.test(out.note)) toast('앞면과 뒷면이 다른 제품으로 보여요');
      const med = isMedCat(it.categoryId);
      if (med) {
        const d = out.med_expiry || '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d))) $('#fExp', el).value = d;
        MED.forEach(([k]) => { if (out['med_' + k]) medIn(k).value = out['med_' + k]; });
        showMed();
      }
      if (isNew && !medOnly && typeof out.consumable === 'boolean') $('#fMin', el).value = out.consumable ? 1 : 0;
      const box = $('#newCatSug', el);
      if (out.new_category && !medOnly && !S.cats.some(c => c.name === out.new_category) && box) {
        box.innerHTML = `<button class="chip soft" style="margin:8px 0 0">＋ ‘${esc(out.new_category)}’ 카테고리 만들고 선택</button>`;
        box.firstChild.onclick = async () => {
          const c = { id: uid(), name: out.new_category, emoji: '📦', keywords: [out.name], order: S.cats.length };
          S.cats.push(c); await db.put('categories', c); box.innerHTML = '';
        };
      }
      if (st) st.innerHTML = `<b>AI가 채웠어요</b><br>${med && !$('#fExp', el).value ? '유통기한은 사진에서 못 찾았어요. 직접 넣어주세요' : '맞는지 확인하고 저장하세요'}`;
      if (btn) { btn.disabled = false; btn.innerHTML = '✨ 다시 분석'; }
      bkDone(backFile ? '✓ 뒷면까지 분석했어요 · 다시 찍기' : '📷 뒷면도 찍어서 함께 분석');
      return true;
    } catch (e) {
      console.error(e);
      if (!alive) return true;
      if (st) st.innerHTML = `<b>AI 분석 실패</b><br>${esc(e.message || e)}`;
      if (btn) { btn.disabled = false; btn.innerHTML = '✨ AI로 다시 시도'; }
      bkDone('📷 뒷면도 찍어서 함께 분석');
      toast(e.message || 'AI 분석 실패');
      return false;
    }
  }
  if ($('#aiBtn', el)) $('#aiBtn', el).onclick = () => runAI();

  return {
    alive: () => alive,
    runAI,
    setBarcode: code => { $('#fCode', el).value = code; },
    close: () => sh.close(),
    setStatus: t => { const s = $('#recStatus', el); if (s) s.innerHTML = `<b>사진 분석 중</b><br>${esc(t)}`; },
    applyRecognition(a, code) {
      $('.shade', el)?.remove();
      if (code) $('#fCode', el).value = code;
      if (!a) { $('#recStatus', el).innerHTML = '글자를 읽지 못했어요.<br>직접 입력하거나 ‘텍스트 스캔’을 써보세요.'; return; }
      const nameI = $('#fName', el), brandI = $('#fBrand', el);
      if (a.name && !nameI.value) nameI.value = a.name;
      if (a.brand && !brandI.value) brandI.value = a.brand;
      if (a.categoryId && !it.categoryId) $(`#fCat [data-v="${a.categoryId}"]`, el)?.click();
      if (a.spec) {
        const map = { ml: 'ml', mL: 'ml', ML: 'ml', l: 'L', L: 'L', g: 'g', kg: 'kg', KG: 'kg', Kg: 'kg', 롤: '롤', 정: '개', 캡슐: '개', 포: '포', 병: '병', 팩: '팩', 봉: '봉' };
        const u = map[a.spec.unit];
        if (u === '롤') { $(`#fUnit [data-v="롤"]`, el)?.click(); }
        if (!memoEl.value) { memoEl.value = `용량 ${a.spec.amount}${a.spec.unit}`; grow(); }
      }
      const found = [a.name && '이름', a.brand && '브랜드', a.categoryId && '카테고리'].filter(Boolean);
      $('#recStatus', el).innerHTML = found.length ? `<b>${found.join('·')}</b> 자동 입력됨<br>맞는지 확인하고 세부 항목을 골라주세요` : '자동 입력할 정보를 찾지 못했어요.<br>아래 인식된 글자를 눌러 채워보세요.';
      if (a.chips.length) {
        $('#ocrBox', el).hidden = false;
        $('#ocrChips', el).innerHTML = a.chips.map(c => `<button class="chip">${esc(c)}</button>`).join('');
        $$('#ocrChips .chip', el).forEach(b => b.onclick = () => {
          const inp = fillTarget === 'name' ? nameI : brandI;
          inp.value = inp.value && fillTarget === 'name' && !inp.value.includes(b.textContent) && inp._chipped ? inp.value + ' ' + b.textContent : b.textContent;
          inp._chipped = true;
        });
      }
    },
  };
}

const today = () => new Date().toISOString().slice(0, 10);

// ---------- 백업 ----------
const blobToB64 = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
async function b64ToBlob(d) { return (await fetch(d)).blob(); }

async function exportJSON() {
  const items = await Promise.all(S.items.map(async i => ({ ...i, photo: i.photo ? await blobToB64(i.photo) : null })));
  const places = PL.exportData();
  places.boxes = await Promise.all(places.boxes.map(async b => ({ ...b, photo: b.photo ? await blobToB64(b.photo) : null })));
  const data = { app: 'salim', version: 2, exportedAt: new Date().toISOString(), categories: S.cats, units: S.units, places, plan: PL.P.plan ? await blobToB64(PL.P.plan) : null, brands: S.brands, items };
  await saveFile(new Blob([JSON.stringify(data)], { type: 'application/json' }), `살림창고-백업-${today()}.json`);
  localStorage.lastBackup = Date.now();
}

async function importJSON(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'salim') throw new Error('형식 오류');
    confirmSheet(`백업(${data.items.length}개 물품)으로 현재 데이터를 바꿀까요?`, '복원', async () => {
      const items = await Promise.all(data.items.map(async i => ({ ...i, photo: i.photo ? await b64ToBlob(i.photo) : null })));
      await db.clear('items'); await db.clear('categories');
      await db.putMany('categories', data.categories); await db.putMany('items', items);
      await db.setMeta('units', data.units); await db.setMeta('brands', data.brands || []);
      if (data.places?.boxes) data.places.boxes = await Promise.all(data.places.boxes.map(async b => ({ ...b, photo: b.photo ? await b64ToBlob(b.photo) : null })));
      if (data.places) await PL.importData(data.places, data.plan ? await b64ToBlob(data.plan) : null);
      else { await db.setMeta('places', null); await db.setMeta('locations', data.locations || DEFAULT_LOCATIONS); }
      location.reload();
    });
  } catch (e) { toast('백업 파일을 읽을 수 없어요'); }
}

async function exportCSV() {
  const head = ['이름', '브랜드', '카테고리', '수량', '단위', '최소수량', '상태', '보관위치', '유통기한', '구매일', '바코드', '메모', ...MED.map(m => m[1]), '등록일', '수정일'];
  const d = t => t ? new Date(t).toISOString().slice(0, 10) : '';
  const rows = S.items.map(i => [i.name, i.brand, catOf(i.categoryId)?.name, i.qty, i.unit, i.minQty, isOut(i) ? '없음' : isLow(i) ? '부족' : '충분', i.location, i.expiry, i.purchasedAt, i.barcode, i.memo, ...MED.map(m => i[m[0]] || ''), d(i.createdAt), d(i.updatedAt)]);
  const csv = '﻿' + [head, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  await saveFile(new Blob([csv], { type: 'text/csv' }), `살림-${today()}.csv`);
}

async function saveFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  // iOS: 공유 시트 → ‘파일에 저장’ (공유 대상은 사용자가 직접 선택)
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------- 시트 ----------
function sheet(title, html) {
  const host = $('#sheetHost');
  const bd = document.createElement('div'); bd.className = 'backdrop';
  const el = document.createElement('div'); el.className = 'sheet';
  el.innerHTML = `<div class="grab"></div><header><button class="textbtn" data-close>닫기</button><h2>${esc(title)}</h2><span style="width:44px"></span></header><div class="body">${html}</div>`;
  host.append(bd, el);
  requestAnimationFrame(() => { bd.classList.add('open'); el.classList.add('open'); });
  document.body.style.overflow = 'hidden';
  const api = {
    el,
    onClose: null,
    setBody(h) { $('.body', el).innerHTML = h; },
    close() {
      api.onClose?.();
      bd.classList.remove('open'); el.classList.remove('open');
      setTimeout(() => { bd.remove(); el.remove(); if (!host.children.length) document.body.style.overflow = ''; }, 300);
    },
  };
  bd.onclick = api.close; $('[data-close]', el).onclick = api.close;
  // 아래로 끌어 닫기
  let y0 = null;
  const grabArea = [$('.grab', el), $('header', el)];
  grabArea.forEach(g => {
    g.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; el.style.transition = 'none'; }, { passive: true });
    g.addEventListener('touchmove', e => { if (y0 == null) return; const dy = Math.max(0, e.touches[0].clientY - y0); el.style.transform = `translateY(${dy}px)`; }, { passive: true });
    g.addEventListener('touchend', e => { const dy = e.changedTouches[0].clientY - y0; el.style.transition = ''; el.style.transform = ''; y0 = null; if (dy > 100) api.close(); });
  });
  return api;
}

function actionSheet(title, actions) {
  const sh = sheet('', `<div class="status" style="text-align:center;margin:0 0 10px;white-space:pre-line">${esc(title)}</div><div class="list">${actions.map((a, i) => `<button class="row plain" data-a="${i}" style="justify-content:center;color:var(--accent);font-size:17px">${esc(a.label)}</button>`).join('')}</div>`);
  $$('[data-a]', sh.el).forEach(b => b.onclick = () => { sh.close(); actions[+b.dataset.a].fn(); });
}
function confirmSheet(msg, ok, fn) {
  const sh = sheet('', `<div class="status" style="text-align:center;font-size:15px;color:var(--ink);margin:6px 0">${esc(msg)}</div><button class="btn danger" id="cfOk">${esc(ok)}</button><button class="btn ghost" id="cfNo" style="margin-top:10px">취소</button>`);
  $('#cfOk', sh.el).onclick = () => { sh.close(); fn(); };
  $('#cfNo', sh.el).onclick = sh.close;
}

// 다른 시트에서 새 카테고리를 만들면 열린 물품 시트의 칩도 갱신
const _put = db.put.bind(db);
db.put = async (store, val) => {
  const r = await _put(store, val);
  if (store === 'categories') {
    const box = document.querySelector('#fCat');
    if (box && !box.querySelector(`[data-v="${val.id}"]`)) {
      const b = document.createElement('button'); b.className = 'chip'; b.dataset.v = val.id; b.textContent = `${val.emoji} ${val.name}`;
      box.insertBefore(b, box.querySelector('[data-newcat]'));
      b.onclick = () => { $$('#fCat [data-v]').forEach(x => x.classList.toggle('on', x === b)); box._pick?.(val.id); };
      b.onclick();
    }
  }
  return r;
};

init();
