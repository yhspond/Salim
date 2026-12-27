// 시뮬레이터의 사파리에서 앱을 iframe으로 열고 실제 화면을 눌러 보며 확인. 결과는 run.py 서버로 보냄.
// 데이터는 모두 여기서 만든 가짜 물건입니다.
const phase = new URLSearchParams(location.search).get('phase');
const post = (p, d) => fetch(p, { method: 'POST', body: JSON.stringify(d) });
const wait = ms => new Promise(r => setTimeout(r, ms));
const check = (name, ok, info = '') => post('/__log', { phase, name, ok: !!ok, info: String(info) });
const shot = name => post('/__shot', { name });
let fr;
const win = () => fr.contentWindow, doc = () => fr.contentDocument;
const $ = s => doc()?.querySelector(s), $$ = s => [...(doc()?.querySelectorAll(s) || [])];
async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { } await wait(100); }
  throw new Error('기다리다 멈춤: ' + what);
}
async function openApp() {
  fr?.remove(); fr = document.createElement('iframe'); fr.src = '/'; document.body.append(fr);
  await until(() => $('#groupSeg'), '첫 화면'); await wait(500);
}
const top_ = s => `.sheet.open:last-of-type ${s}`;
async function tap(s) { (await until(() => $(s), s)).click(); await wait(500); }
const openDB = () => new Promise((r, j) => { const q = indexedDB.open('salim'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
function picture(i, text) {
  const c = document.createElement('canvas'); c.width = text ? 900 : 480; c.height = 480; const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, 480);
  if (text) { x.fillStyle = '#000'; x.font = 'bold 110px "Apple SD Gothic Neo"'; text.forEach((t, k) => x.fillText(t, 60, 170 + k * 170)); }
  else for (let k = 0; k < 2000; k++) { x.fillStyle = `hsl(${(k * 37 + i * 50) % 360} 80% 50%)`; x.fillRect((k * 71) % 480, (k * 113) % 480, 30, 30); }
  return new Promise(r => c.toBlob(r, 'image/jpeg', .85));
}
async function openBox() { await tap('[data-g="loc"]'); if (!$('.boxb')) await tap('[data-box]'); await wait(700); }
async function photos(name) {
  const a = $$('.boxb img'); await wait(300);
  const good = a.filter(i => i.complete && i.naturalWidth > 0).length;
  await check(name, good === 12, `정상 ${good} / 12장`);
}
async function readable(name) {
  const { db } = await import('/js/db.js'); let n = 0;
  for (const i of await db.all('items')) { try { if (i.photo && (await i.photo.arrayBuffer()).byteLength) n++; } catch { } }
  await check(name, n === 12, `${n} / 12장`);
}

const phases = {
  // 물건 12개를 예전 방식(Blob)으로 넣고 → 박스에 한 번에 담기
  async pack() {
    await openApp();
    const o = await openDB(), ph = []; for (let i = 0; i < 12; i++) ph.push(await picture(i));
    await new Promise((r, j) => {
      const t = o.transaction(['items', 'meta'], 'readwrite'); t.oncomplete = r; t.onabort = () => j(t.error);
      ph.forEach((p, i) => t.objectStore('items').put({ id: 'i' + i, name: '테스트 물건 ' + (i + 1), brand: '브랜드', categoryId: 'x', qty: i ? 1 : 4, unit: '개', minQty: 0, placeId: 'r1', location: '베란다', memo: '', expiry: '', barcode: '', createdAt: i + 1, updatedAt: 1, photo: p }));
      t.objectStore('meta').put({ key: 'places', value: { rooms: [{ id: 'r1', name: '베란다', x: null, y: null }, { id: 'r2', name: '안방', x: null, y: null }], spots: [], boxes: [{ id: 'b1', name: '테스트 박스', parentId: 'r1', photo: null }] } });
    });
    o.close(); await openApp(); await openBox(); await tap('[data-pack]'); await tap(top_('#pkAll'));
    const h = $(top_('header')).getBoundingClientRect(), b = $(top_('#pkOk')).getBoundingClientRect();
    await check('창의 제목과 버튼이 화면 안에 보임', h.top >= 0 && b.bottom <= win().innerHeight, `위 ${h.top | 0}, 아래 ${b.bottom | 0} / 화면 ${win().innerHeight}`);
    await shot('1-담기');
    await tap(top_('#pkOk')); await wait(1200); if (!$('.boxb')) await tap('[data-box]'); await wait(700);
    await photos('박스에 담은 직후 사진'); await shot('2-담은후');
    await tap('.boxb [data-d="1"]'); await photos('수량 바꾼 뒤 사진');
    await check('가로로 넘치지 않음', doc().documentElement.scrollWidth <= win().innerWidth, `${doc().documentElement.scrollWidth} / ${win().innerWidth}`);
  },
  // 앱(사파리)을 완전히 껐다 켠 뒤
  async reopen() {
    await openApp(); await wait(4000); await openApp(); // 업데이트는 두 번째 열 때 반영되면 됨
    const want = (await (await fetch('/sw.js?x=' + Date.now(), { cache: 'reload' })).text()).match(/salim-v\d+/)[0];
    await until(async () => (await caches.keys()).includes(want), '새 버전 캐시', 20000).then(() => check('최신 버전으로 바뀜', true, want), async e => check('최신 버전으로 바뀜', false, want + ' / ' + await caches.keys()));
    await openApp(); await openBox();
    await photos('껐다 켠 뒤 사진'); await readable('사진 원본 읽기'); await shot('3-다시열기');
    // 박스 옮기기
    await tap('[data-editbox]'); await tap(top_('[data-room="r2"]')); await tap(top_('#bSave')); await wait(800);
    const { db } = await import('/js/db.js'); const all = await db.all('items');
    await check('박스를 옮기면 물건도 함께', all.length === 12 && all.every(i => i.location === '안방 › 📦 테스트 박스'), all[0].location);
    // 백업 → 복원
    let file; const nav = win().navigator;
    Object.defineProperty(nav, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(nav, 'share', { value: async d => { file = d.files[0]; }, configurable: true });
    await tap('[data-tab="settings"]'); await tap('#sBackup'); await until(() => file, '백업 파일');
    const j = JSON.parse(await file.text()); await check('백업에 사진 포함', j.items.filter(i => i.photo?.startsWith('data:image')).length === 12, `${(file.size / 1024) | 0}KB`);
    const dt = new DataTransfer(); dt.items.add(file); const inp = $('#importInput'); inp.files = dt.files; inp.dispatchEvent(new (win().Event)('change'));
    await tap(top_('#cfOk')); await wait(3000); await openApp(); await openBox(); await photos('복원한 뒤 사진');
  },
  // 사진 등록 + 기기 안 글자 인식
  async ocr() {
    await openApp(); const f = new File([await picture(0, ['주방세제', '750ml'])], 'a.jpg', { type: 'image/jpeg' });
    const dt = new DataTransfer(); dt.items.add(f); const inp = $('#libInput'); inp.files = dt.files; inp.dispatchEvent(new (win().Event)('change'));
    const name = await until(() => $(top_('#fName'))?.value, '글자 인식', 90000);
    await check('사진에서 글자 인식', /세제|주방/.test(name), name); await shot('4-인식');
    await tap(top_('#fSave')); await wait(800); await tap('[data-g="item"]');
    await check('인식한 물건 저장', $$('.card,.row').some(c => c.textContent.includes(name)) && $$('#results img').every(i => i.naturalWidth > 0));
  },
};
addEventListener('error', e => check('오류 없음', false, e.message));
try { await phases[phase](); } catch (e) { await check('끝까지 실행', false, e.message); await shot('오류-' + phase); }
await post('/__done', { phase });
