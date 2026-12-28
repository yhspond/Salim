// 오프라인 캐시: 앱과 인식 모델을 기기에 보관. 같은 주소(앱 자신)의 파일만 다룹니다.
const VERSION = 'salim-v10';
const MODELS = 'salim-models-v1'; // 인식 모델(17MB)은 따로 보관: 앱을 업데이트해도 다시 받지 않음
const CORE = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/db.js', 'js/dict.js', 'js/recognize.js', 'js/ai.js', 'js/places.js', 'js/boxes.js', 'vendor/anthropic/sdk.mjs',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
];
const HEAVY = [
  'vendor/tesseract/tesseract.min.js', 'vendor/tesseract/worker.min.js',
  'vendor/tesseract/core/tesseract-core-lstm.wasm.js', 'vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js',
  'vendor/lang/kor.traineddata.gz', 'vendor/lang/eng.traineddata.gz',
  'vendor/zxing/zxing-reader.js', 'vendor/zxing/zxing_reader.wasm',
];
const isModel = url => HEAVY.some(h => url.pathname.endsWith('/' + h)) || url.pathname.includes('/vendor/tesseract/core/');

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    // 브라우저 임시 캐시에 남은 옛 파일이 섞이지 않게 항상 서버에서 새로 받음
    await c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const models = await caches.open(MODELS);
    for (const k of await caches.keys()) {
      if (k === VERSION || k === MODELS || !k.startsWith('salim-')) continue;
      // 예전 버전이 받아 둔 모델은 옮겨서 재사용
      const old = await caches.open(k);
      for (const req of await old.keys()) {
        if (isModel(new URL(req.url)) && !(await models.match(req))) await models.put(req, await old.match(req));
      }
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});
// 화면이 뜬 뒤 앱이 요청하면, 아직 없는 모델만 뒤에서 받아 둠
self.addEventListener('message', e => {
  if (e.data !== 'models') return;
  e.waitUntil((async () => {
    const c = await caches.open(MODELS);
    for (const u of HEAVY) if (!(await c.match(u))) await c.add(u).catch(() => {});
  })());
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    // 한 버전의 파일은 설치 때 받은 그대로만 사용 (새 파일과 옛 파일이 섞이지 않게)
    const c = await caches.open(isModel(url) ? MODELS : VERSION);
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const r = await fetch(e.request);
      if (r.ok && isModel(url)) e.waitUntil(c.put(e.request, r.clone()));
      return r;
    } catch { return new Response('offline', { status: 503 }); }
  })());
});
