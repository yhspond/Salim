// 로컬 저장소 (IndexedDB). 모든 데이터는 이 기기 안에만 저장됩니다.
const DB_NAME = 'salim';
const DB_VER = 1;
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) {
        const s = db.createObjectStore('items', { keyPath: 'id' });
        s.createIndex('categoryId', 'categoryId');
        s.createIndex('barcode', 'barcode');
      }
      if (!db.objectStoreNames.contains('categories')) db.createObjectStore('categories', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// ---------- 사진 저장 방식 ----------
// 아이폰(WebKit)에서는 DB에서 꺼낸 Blob이 DB 안의 파일을 가리켜서, 같은 기록을 다시 저장하면
// 화면에 들고 있던 사진이 깨질 수 있음. 그래서 DB에는 바이트(ArrayBuffer)로 저장하고,
// 앱은 DB와 무관한 메모리 사본만 사용함.
const plain = v => v && typeof v === 'object' && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype);
const hasBlob = v => v instanceof Blob || (plain(v) && !v.__blob && Object.values(v).some(hasBlob));
const packed = new WeakMap(); // Blob → 저장용 바이트

async function mapDeep(v, fn) {
  const r = await fn(v);
  if (r !== undefined) return r;
  if (!plain(v)) return v;
  const out = Array.isArray(v) ? [] : {};
  for (const k of Object.keys(v)) out[k] = await mapDeep(v[k], fn);
  return out;
}
const encode = v => mapDeep(v, async x => {
  if (!(x instanceof Blob)) return undefined;
  if (!packed.has(x)) packed.set(x, { __blob: true, type: x.type, buf: await x.arrayBuffer() });
  return packed.get(x);
});
function fromBytes(p) { const b = new Blob([p.buf], { type: p.type }); packed.set(b, p); return b; }

export const lost = { count: 0 }; // 읽지 못한 사진 수
async function decode(v) {
  let bad = false;
  const val = await mapDeep(v, async x => {
    if (x && x.__blob) return fromBytes(x);
    if (!(x instanceof Blob)) return undefined;
    try {
      const buf = await x.arrayBuffer();
      if (!buf.byteLength) throw new Error('empty');
      return fromBytes({ __blob: true, type: x.type, buf });
    } catch { bad = true; lost.count++; return null; }
  });
  return { val, bad };
}
// 읽은 값을 풀고, 예전 방식(Blob)이면 새 방식으로 옮겨 적음. 못 읽은 사진이 있는 기록은 원본을 건드리지 않음
async function open1(store, raw) {
  if (raw === undefined) return raw;
  const { val, bad } = await decode(raw);
  if (!bad && hasBlob(raw)) await write(store, [val]).catch(e => console.warn('migrate', e));
  return val;
}
// 쓰기는 순서대로 하나씩 (나중 저장이 먼저 끝나 옛값으로 덮이는 일 방지)
let queue = Promise.resolve();
function write(store, vals) {
  const run = async () => {
    const enc = [];
    for (const v of vals) enc.push(await encode(v));
    return tx(store, 'readwrite', s => { enc.forEach(v => s.put(v)); });
  };
  const p = queue.then(run);
  queue = p.catch(() => {});
  return p;
}

export const db = {
  async all(store) {
    const out = [];
    for (const raw of await tx(store, 'readonly', s => req2p(s.getAll()))) out.push(await open1(store, raw));
    return out;
  },
  async get(store, id) { return open1(store, await tx(store, 'readonly', s => req2p(s.get(id)))); },
  put: (store, val) => write(store, [val]).then(() => val),
  putMany: (store, vals) => write(store, vals),
  del: (store, id) => tx(store, 'readwrite', s => { s.delete(id); }),
  clear: store => tx(store, 'readwrite', s => { s.clear(); }),
  async meta(key, fallback) {
    const r = await this.get('meta', key);
    return r ? r.value : fallback;
  },
  setMeta(key, value) { return this.put('meta', { key, value }); },
};

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
