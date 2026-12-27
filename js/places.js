// 보관 위치: 방 > 세부위치 2단계 + 우리집 평면도(사진) 위 핀.
// 평면도 이미지와 위치 정보는 모두 이 기기(IndexedDB)에만 저장됩니다.
export function createPlaces(ctx) {
  const { db, uid, sheet, actionSheet, confirmSheet, toast, esc, $, $$, loadImage } = ctx;
  const P = { rooms: [], spots: [], boxes: [], plan: null, planUrl: null };

  // ---------- 데이터 ----------
  async function load(defaultRooms) {
    const saved = await db.meta('places', null);
    if (saved) { P.rooms = saved.rooms || []; P.spots = saved.spots || []; P.boxes = saved.boxes || []; }
    else {
      // 예전 버전의 한 단계 위치 목록을 '방'으로 옮김
      const old = await db.meta('locations', defaultRooms);
      P.rooms = old.map((name, i) => ({ id: uid(), name, x: null, y: null, order: i }));
      await save();
    }
    setPlan(await db.meta('plan', null));
  }
  const save = () => db.setMeta('places', { rooms: P.rooms, spots: P.spots, boxes: P.boxes });
  function setPlan(blob) {
    if (P.planUrl) URL.revokeObjectURL(P.planUrl);
    P.plan = blob; P.planUrl = blob ? URL.createObjectURL(blob) : null;
  }
  const room = id => P.rooms.find(r => r.id === id);
  const spot = id => P.spots.find(s => s.id === id);
  const box = id => P.boxes.find(b => b.id === id); // {id, name, parentId(방·세부위치·null), photo}
  const get = id => room(id) || spot(id) || box(id);
  const parentOf = id => spot(id)?.roomId || box(id)?.parentId || null;
  // 자기 자신부터 방까지 올라가는 목록
  function chain(id) { const out = []; for (let x = id; x && get(x); x = parentOf(x)) out.push(x); return out; }
  const spotsOf = roomId => P.spots.filter(s => s.roomId === roomId);
  const roomIdOf = id => chain(id).find(x => room(x)) || null;
  const boxesAt = id => P.boxes.filter(b => (get(b.parentId) ? b.parentId : null) === id);
  async function putBox(b) { const i = P.boxes.findIndex(x => x.id === b.id); if (i >= 0) P.boxes[i] = b; else P.boxes.push(b); await save(); }
  async function delBox(id) { P.boxes = P.boxes.filter(b => b.id !== id); await save(); }
  function label(id) {
    const r = room(id); if (r) return r.name;
    const b = box(id); if (b) return [label(b.parentId), `📦 ${b.name}`].filter(Boolean).join(' › ');
    const s = spot(id); if (!s) return '';
    return `${room(s.roomId)?.name || ''} › ${s.name}`;
  }
  const shortName = id => get(id)?.name || '';
  // 그 위치 자체 + 그 안의 세부위치·박스 전체
  const covers = (filterId, placeId) => chain(placeId).includes(filterId);
  // 방 순서 → 세부위치 순서
  function ordered() {
    const out = [];
    for (const r of P.rooms) { out.push(r.id); for (const s of spotsOf(r.id)) out.push(s.id); }
    return out;
  }
  function findByLabel(text) {
    if (!text) return null;
    const [a, b] = text.split('›').map(t => t.trim());
    const r = P.rooms.find(x => x.name === a);
    if (!r) return null;
    if (!b) return r.id;
    return P.spots.find(s => s.roomId === r.id && s.name === b)?.id || r.id;
  }

  // ---------- 평면도 그리기 ----------
  // pins: [{id, text, count, on}] ; 위치가 지정된 핀만 표시
  function planHTML({ counts = null, selected = null, placing = false } = {}) {
    if (!P.planUrl) return '';
    const pins = [...P.rooms, ...P.spots].filter(p => p.x != null).map(p => {
      const n = counts ? (counts[p.id] || 0) : null;
      const isRoom = !!room(p.id);
      return `<button class="pin ${isRoom ? 'room' : ''} ${selected && covers(p.id, selected) && selected === p.id ? 'on' : ''} ${counts && !n ? 'empty' : ''}" data-pin="${p.id}" style="left:${(p.x * 100).toFixed(2)}%;top:${(p.y * 100).toFixed(2)}%">${esc(p.name)}${n ? `<i>${n}</i>` : ''}</button>`;
    }).join('');
    return `<div class="plan ${placing ? 'placing' : ''}"><img src="${P.planUrl}" alt="평면도" draggable="false">${pins}</div>`;
  }
  function bindPlan(root, { onPin, onTap } = {}) {
    const plan = $('.plan', root); if (!plan) return;
    plan.addEventListener('click', e => {
      const pin = e.target.closest('[data-pin]');
      if (pin) { e.stopPropagation(); onPin && onPin(pin.dataset.pin); return; }
      if (!onTap) return;
      const r = plan.getBoundingClientRect();
      onTap(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
    });
  }

  // ---------- 관리 화면 (설정 → 보관 위치) ----------
  function openManager(onChange) {
    let placing = null; // 핀을 옮길 위치 id
    const sh = sheet('보관 위치 · 평면도', '');
    const changed = async () => { await save(); onChange && onChange(); draw(); };
    function draw() {
      sh.setBody(`
        ${P.planUrl ? `
          ${placing ? `<div class="banner">📍 <b>${esc(label(placing))}</b> — 평면도에서 자리를 눌러주세요 <button class="textbtn" id="cancelPlace">취소</button></div>` : '<div class="section-f" style="margin:0 4px 8px">평면도를 누르면 그 자리에 위치를 추가해요. 핀을 누르면 수정할 수 있어요.</div>'}
          ${planHTML({ placing: !!placing })}
          <div class="btnrow"><button class="btn ghost" id="planChange" style="height:42px;font-size:15px;margin-top:10px">평면도 바꾸기</button><button class="btn danger" id="planDel" style="height:42px;font-size:15px;margin-top:10px">평면도 삭제</button></div>`
        : `<button class="planadd" id="planChange"><span style="font-size:36px">📐</span><b>우리집 평면도 넣기</b><small>네이버부동산 등의 평면도 캡처나 사진을 골라주세요<br>사진은 이 아이폰에만 저장돼요</small></button>`}
        <div class="section-h">방 · 세부 위치</div>
        <div class="list">${P.rooms.map(r => `
          <button class="row plain" data-edit="${r.id}"><div class="tx"><b>${esc(r.name)}</b></div><span class="end">${r.x != null ? '📍' : ''}${ctx.countOf ? `<small>${ctx.countOf(r.id, true)}</small>` : ''}</span></button>
          ${spotsOf(r.id).map(s => `<button class="row plain sub" data-edit="${s.id}"><div class="tx"><span>└ ${esc(s.name)}</span></div><span class="end">${s.x != null ? '📍' : ''}${ctx.countOf ? `<small>${ctx.countOf(s.id, true)}</small>` : ''}</span></button>`).join('')}
          <button class="row plain sub addspot" data-addspot="${r.id}"><div class="tx"><span>＋ ${esc(r.name)} 세부 위치</span></div></button>`).join('')}
          <button class="row plain" id="addRoom" style="color:var(--accent)"><div class="tx"><b>＋ 방 추가</b></div></button>
        </div>
        <div class="section-f">예: 안방 › 화장대, 안방 › 옷장, 앞베란다 › 선반</div>`);
      const el = sh.el;
      bindPlan(el, {
        onPin: id => placing ? null : editPlace(id),
        onTap: (x, y) => {
          if (placing) { const p = get(placing); p.x = x; p.y = y; placing = null; changed(); return; }
          addAt(x, y);
        },
      });
      $('#planChange', el).onclick = pickPlan;
      if ($('#planDel', el)) $('#planDel', el).onclick = () => confirmSheet('평면도를 삭제할까요? (위치 목록은 남아요)', '삭제', async () => {
        setPlan(null); await db.setMeta('plan', null);
        [...P.rooms, ...P.spots].forEach(p => { p.x = p.y = null; }); changed();
      });
      if ($('#cancelPlace', el)) $('#cancelPlace', el).onclick = () => { placing = null; draw(); };
      $$('[data-edit]', el).forEach(b => b.onclick = () => editPlace(b.dataset.edit));
      $$('[data-addspot]', el).forEach(b => b.onclick = () => nameSheet(`${room(b.dataset.addspot).name} 세부 위치`, '', '예: 옷장, 화장대', name => {
        P.spots.push({ id: uid(), roomId: b.dataset.addspot, name, x: null, y: null }); changed();
      }));
      $('#addRoom', el).onclick = () => nameSheet('방 추가', '', '예: 안방, 작은방, 앞베란다', name => {
        P.rooms.push({ id: uid(), name, x: null, y: null, order: P.rooms.length }); changed();
      });
    }
    function editPlace(id) {
      const p = get(id), isRoom = !!room(id);
      actionSheet(label(id), [
        { label: '이름 수정', fn: () => nameSheet('이름 수정', p.name, '', name => { p.name = name; changed(); ctx.onRenamed && ctx.onRenamed(); }) },
        ...(P.planUrl ? [{ label: p.x != null ? '📍 평면도에서 위치 옮기기' : '📍 평면도에 표시하기', fn: () => { placing = id; draw(); toast('평면도에서 자리를 눌러주세요'); } }] : []),
        ...(p.x != null ? [{ label: '평면도에서 핀 빼기', fn: () => { p.x = p.y = null; changed(); } }] : []),
        ...(isRoom && P.rooms.indexOf(p) > 0 ? [{ label: '↑ 위로 이동', fn: () => { const i = P.rooms.indexOf(p); [P.rooms[i - 1], P.rooms[i]] = [P.rooms[i], P.rooms[i - 1]]; changed(); } }] : []),
        { label: '삭제', fn: () => confirmSheet(`‘${label(id)}’을(를) 삭제할까요?${isRoom && spotsOf(id).length ? ' 세부 위치도 함께 삭제돼요.' : ''} 이곳의 물품과 박스는 ‘위치 미지정’이 돼요.`, '삭제', async () => {
          const gone = isRoom ? [id, ...spotsOf(id).map(s => s.id)] : [id];
          P.rooms = P.rooms.filter(r => !gone.includes(r.id)); P.spots = P.spots.filter(s => !gone.includes(s.id));
          P.boxes.forEach(b => { if (gone.includes(b.parentId)) b.parentId = null; });
          await ctx.onDeleted(gone); await ctx.onRenamed(); changed();
        }) },
      ]);
    }
    function addAt(x, y) {
      let roomId = null;
      const s2 = sheet('여기에 위치 추가', `
        <div class="picker" style="padding:0 0 4px"><div class="lbl">방</div><div class="chipwrap" id="rPick">${P.rooms.map(r => `<button class="chip" data-r="${r.id}">${esc(r.name)}</button>`).join('')}</div></div>
        <div class="form" style="margin-top:8px">
          <div class="field"><label>새 방</label><input id="rNew" placeholder="목록에 없으면 입력" style="text-align:left"></div>
          <div class="field"><label>세부 위치</label><input id="sNew" placeholder="예: 옷장 (비우면 방 자체)" style="text-align:left"></div>
        </div>
        <button class="btn" id="aOk">이 자리에 추가</button>`);
      $$('[data-r]', s2.el).forEach(b => b.onclick = () => { roomId = roomId === b.dataset.r ? null : b.dataset.r; $$('[data-r]', s2.el).forEach(x => x.classList.toggle('on', x.dataset.r === roomId)); if (roomId) $('#rNew', s2.el).value = ''; });
      $('#rNew', s2.el).oninput = () => { roomId = null; $$('[data-r]', s2.el).forEach(x => x.classList.remove('on')); };
      $('#aOk', s2.el).onclick = () => {
        const newName = $('#rNew', s2.el).value.trim(), spotName = $('#sNew', s2.el).value.trim();
        if (!roomId && !newName) return toast('방을 고르거나 입력해주세요');
        let r = roomId ? room(roomId) : P.rooms.find(x => x.name === newName);
        if (!r) { r = { id: uid(), name: newName, x: null, y: null, order: P.rooms.length }; P.rooms.push(r); }
        if (spotName) {
          const ex = P.spots.find(s => s.roomId === r.id && s.name === spotName);
          if (ex) { ex.x = x; ex.y = y; } else P.spots.push({ id: uid(), roomId: r.id, name: spotName, x, y });
        } else { r.x = x; r.y = y; }
        s2.close(); changed();
      };
    }
    function pickPlan() {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        const c = await loadImage(f, 2000);
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
        setPlan(blob); await db.setMeta('plan', blob); draw(); toast('평면도를 눌러 위치를 추가해보세요');
      };
      inp.click();
    }
    draw();
    return sh;
  }

  function nameSheet(title, value, ph, onOk) {
    const s = sheet(title, `<div class="form"><div class="field"><input id="nIn" value="${esc(value)}" placeholder="${esc(ph)}" maxlength="20" style="text-align:left"></div></div><button class="btn" id="nOk">확인</button>`);
    const inp = $('#nIn', s.el); setTimeout(() => inp.focus(), 350);
    const ok = () => { const v = inp.value.trim(); if (!v) return toast('이름을 입력해주세요'); s.close(); onOk(v); };
    $('#nOk', s.el).onclick = ok; inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
  }

  // ---------- 물품 입력창의 위치 선택 ----------
  // 방 칩 → (선택된 방의) 세부위치 칩, + 평면도에서 고르기
  function pickerHTML(selId, { boxes = true } = {}) {
    const rid = roomIdOf(selId), on = chain(selId);
    // 방을 고르면 그 방의 박스, 아직 안 골랐으면 위치 없는 박스
    const bx = boxes ? P.boxes.filter(b => roomIdOf(b.id) === rid) : [];
    return `<div class="picker"><div class="lbl"><span>보관 위치</span>${P.planUrl ? '<button class="textbtn" id="locMap" style="padding:0;font-size:13px">🗺️ 평면도에서 고르기</button>' : ''}</div>
      <div class="chipwrap" id="locRooms">${P.rooms.map(r => `<button class="chip ${rid === r.id ? 'on' : ''}" data-room="${r.id}">${esc(r.name)}</button>`).join('')}</div>
      <div class="chipwrap spots" id="locSpots">${rid ? spotsOf(rid).map(s => `<button class="chip ${on.includes(s.id) ? 'on' : ''}" data-spot="${s.id}">└ ${esc(s.name)}</button>`).join('') : ''}</div>
      <div class="chipwrap spots" id="locBoxes">${bx.map(b => `<button class="chip ${selId === b.id ? 'on' : ''}" data-inbox="${b.id}">📦 ${esc(b.name)}</button>`).join('')}</div></div>`;
  }
  function bindPicker(root, get_, set_, opts) {
    const wrap = $('#locRooms', root).closest('.picker');
    const redraw = () => { wrap.outerHTML = pickerHTML(get_(), opts); bindPicker(root, get_, set_, opts); };
    $$('[data-room]', wrap).forEach(b => b.onclick = () => { set_(roomIdOf(get_()) === b.dataset.room ? null : b.dataset.room); redraw(); });
    $$('[data-inbox]', wrap).forEach(b => b.onclick = () => { set_(get_() === b.dataset.inbox ? parentOf(b.dataset.inbox) : b.dataset.inbox); redraw(); });
    $$('[data-spot]', wrap).forEach(b => b.onclick = () => { set_(get_() === b.dataset.spot ? roomIdOf(b.dataset.spot) : b.dataset.spot); redraw(); });
    if ($('#locMap', wrap)) $('#locMap', wrap).onclick = () => openMapPicker(get_(), id => { set_(id); redraw(); });
  }
  function openMapPicker(selId, onPick) {
    const s = sheet('평면도에서 위치 선택', `<div class="section-f" style="margin:0 4px 8px">핀을 눌러 위치를 고르세요</div>${planHTML({ selected: selId })}
      ${[...P.rooms, ...P.spots].some(p => p.x == null) ? '<div class="section-f">평면도에 없는 위치는 설정 → 보관 위치에서 핀을 찍을 수 있어요.</div>' : ''}`);
    bindPlan(s.el, { onPin: id => { s.close(); onPick(id); } });
  }

  // ---------- 백업 ----------
  function exportData() { return { rooms: P.rooms, spots: P.spots, boxes: P.boxes }; }
  async function importData(d, planBlob) {
    P.rooms = d?.rooms || []; P.spots = d?.spots || []; P.boxes = d?.boxes || []; await save();
    setPlan(planBlob || null); await db.setMeta('plan', planBlob || null);
  }

  return { P, load, box, boxesAt, putBox, delBox, chain, label, shortName, get, room, spot, spotsOf, roomIdOf, covers, ordered, findByLabel, planHTML, bindPlan, openManager, pickerHTML, bindPicker, exportData, importData };
}
