// 박스: 방/세부위치 안에 놓인 물건 묶음. 위치 데이터는 places.js 가 가지고, 여기는 화면만 담당합니다.
export function createBoxes(ctx) {
  const { S, PL, db, uid, sheet, confirmSheet, toast, esc, $, $$, makeThumb, itemThumb, render } = ctx;
  const open = new Set(); // 펼쳐 둔 박스 (앱을 켤 때는 모두 접힘)
  const urls = new WeakMap();
  const photoUrl = b => {
    if (!b.photo) return null;
    if (!urls.has(b.photo)) urls.set(b.photo, URL.createObjectURL(b.photo));
    return urls.get(b.photo);
  };
  const itemsIn = id => S.items.filter(i => i.placeId === id);

  // 물건을 옮기고 위치 글자도 함께 갱신
  async function move(items, placeId) {
    items.forEach(i => { i.placeId = placeId || null; i.location = placeId ? PL.label(placeId) : ''; });
    if (items.length) await db.putMany('items', items);
  }

  // ---------- 위치 보기의 박스 카드 ----------
  // its: 검색·정렬이 적용된, 이 박스 안의 물건
  function cardHTML(b, its, itemsHTML) {
    const isOpen = open.has(b.id) || !!S.q; // 검색 중이면 찾은 물건이 바로 보이게 펼침
    const u = photoUrl(b);
    const names = its.slice(0, 3).map(i => i.name).join(', ') + (its.length > 3 ? ' 외' : '');
    return `<div class="box ${isOpen ? 'open' : ''}">
      <button class="boxh" data-box="${b.id}" aria-expanded="${isOpen}">
        <div class="ic">${u ? `<img src="${u}" alt="">` : '📦'}</div>
        <div class="tx"><b>${u ? '📦 ' : ''}${esc(b.name)} <em>${its.length}</em></b><small>${esc(names || '비어 있어요')}</small></div>
        <i class="${isOpen ? '' : 'closed'}">⌄</i>
      </button>
      ${isOpen ? `<div class="boxb">${its.length ? itemsHTML(its) : ''}
        <div class="btnrow"><button class="boxact" data-pack="${b.id}">물건 담기·빼기</button><button class="boxact" data-editbox="${b.id}">박스 수정·옮기기</button></div></div>` : ''}
    </div>`;
  }
  function bind(root, redraw) {
    $$('[data-box]', root).forEach(h => h.onclick = () => {
      if (S.q) return;
      const id = h.dataset.box; open.has(id) ? open.delete(id) : open.add(id); redraw();
    });
    $$('[data-pack]', root).forEach(b => b.onclick = () => openPack(PL.box(b.dataset.pack)));
    $$('[data-editbox]', root).forEach(b => b.onclick = () => openEdit(PL.box(b.dataset.editbox)));
  }

  // ---------- 만들기 · 수정 ----------
  function openEdit(box, parentId = null) {
    const isNew = !box;
    const d = box ? { ...box } : { id: uid(), name: '', parentId, photo: null };
    const ph = () => d.photo ? `<img src="${photoUrl(d)}" alt="">` : '📦';
    const n = isNew ? 0 : itemsIn(d.id).length;
    const sh = sheet(isNew ? '새 박스' : '박스 수정', `
      <div class="hero"><button class="ph" id="bPh" aria-label="박스 사진">${ph()}</button><div class="status">박스 겉모습을 찍어두면<br>실물을 찾기 쉬워요 (선택)</div></div>
      <div class="form"><div class="field"><label>이름</label><input id="bName" value="${esc(d.name)}" placeholder="예: 겨울옷 박스" maxlength="20" autocomplete="off"></div></div>
      <div class="section-h">박스가 있는 곳</div>
      <div class="form">${PL.pickerHTML(d.parentId, { boxes: false })}</div>
      ${n ? `<div class="section-f">위치를 바꾸면 안에 있는 물건 ${n}개도 함께 옮겨져요.</div>` : ''}
      <button class="btn" id="bSave">${isNew ? '만들고 물건 담기' : '저장'}</button>
      ${isNew ? '' : '<button class="btn danger" id="bDel">박스 삭제</button>'}`);
    const el = sh.el;
    PL.bindPicker(el, () => d.parentId, v => { d.parentId = v; }, { boxes: false });
    $('#bPh', el).onclick = () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => { const f = inp.files[0]; if (!f) return; d.photo = await makeThumb(f); $('#bPh', el).innerHTML = ph(); };
      inp.click();
    };
    $('#bSave', el).onclick = async () => {
      d.name = $('#bName', el).value.trim();
      if (!d.name) { $('#bName', el).focus(); return toast('박스 이름을 입력해주세요'); }
      await PL.putBox(d);
      await move(itemsIn(d.id), d.id); // 이름·위치가 바뀌면 안의 물건 위치 표시도 갱신
      if (isNew) open.add(d.id);
      sh.close(); render();
      if (isNew) openPack(PL.box(d.id)); else toast('저장됨');
    };
    if (!isNew) $('#bDel', el).onclick = () => confirmSheet(
      `‘${d.name}’ 박스를 삭제할까요?${n ? ` 안의 물건 ${n}개는 지워지지 않고 ‘${box.parentId ? PL.label(box.parentId) : '위치 미지정'}’에 남아요.` : ''}`, '삭제', async () => {
        await move(itemsIn(d.id), box.parentId);
        await PL.delBox(d.id);
        if (S.placeFilter === d.id) S.placeFilter = null;
        sh.close(); render();
      });
  }

  // ---------- 여러 개 한 번에 담기 ----------
  function openPack(box) {
    const picked = new Set(itemsIn(box.id).map(i => i.id));
    const room = PL.roomIdOf(box.id);
    const near = S.items.filter(i => (i.placeId || null) === (box.parentId || null)); // 박스와 같은 자리에 낱개로 있는 물건
    const rank = i => i.placeId === box.id ? 0 : near.includes(i) ? 1 : room && PL.roomIdOf(i.placeId) === room ? 2 : 3;
    const list = [...S.items].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'ko'));
    const where = box.parentId ? PL.label(box.parentId) : '위치 미지정';
    const sh = sheet(`${box.name}에 담기`, !list.length ? '<div class="empty">등록된 물품이 없어요</div>' : `
      <label class="search"><input id="pkQ" type="search" placeholder="이름·브랜드·위치 검색"></label>
      ${near.length ? `<button class="planhint" id="pkAll"></button>` : ''}
      <div class="list" style="margin-top:8px">${list.map(i => `<button class="row pk" data-pk="${i.id}" role="checkbox">${itemThumb(i)}<div class="tx"><b>${esc(i.name)}</b><small>${esc([i.brand, i.location || '위치 미지정'].filter(Boolean).join(' · '))}</small></div><span class="ck"></span></button>`).join('')}</div>
      <div class="packbar"><button class="btn" id="pkOk"></button></div>`);
    if (!list.length) return;
    const el = sh.el;
    const mark = () => {
      $$('[data-pk]', el).forEach(r => { const on = picked.has(r.dataset.pk); r.classList.toggle('on', on); r.setAttribute('aria-checked', on); });
      if (near.length) $('#pkAll', el).textContent = near.every(i => picked.has(i.id)) ? `‘${where}’의 물건 ${near.length}개 선택 해제` : `✓ ‘${where}’의 물건 ${near.length}개 모두 선택`;
      $('#pkOk', el).textContent = `${picked.size}개 담기`;
    };
    $$('[data-pk]', el).forEach(r => r.onclick = () => { const id = r.dataset.pk; picked.has(id) ? picked.delete(id) : picked.add(id); mark(); });
    if (near.length) $('#pkAll', el).onclick = () => { const all = near.every(i => picked.has(i.id)); near.forEach(i => all ? picked.delete(i.id) : picked.add(i.id)); mark(); };
    $('#pkQ', el).oninput = e => {
      const words = e.target.value.toLowerCase().split(/\s+/).filter(Boolean);
      $$('[data-pk]', el).forEach(r => { const t = r.textContent.toLowerCase(); r.hidden = !words.every(w => t.includes(w)); });
    };
    $('#pkOk', el).onclick = async () => {
      await move(S.items.filter(i => !picked.has(i.id) && i.placeId === box.id), box.parentId); // 뺀 물건은 박스가 있던 자리에
      await move(S.items.filter(i => picked.has(i.id) && i.placeId !== box.id), box.id);
      sh.close(); render(); toast(`📦 ${box.name}: ${picked.size}개`);
    };
    mark();
  }

  return { cardHTML, bind, openEdit };
}
