// 사진 인식: 바코드(zxing-wasm) + 글자(Tesseract OCR, 한/영).
// 모든 처리는 이 기기 안에서만 실행됩니다. 모델 파일은 앱과 같은 주소에서만 불러옵니다.
import { BRANDS, parseSpec } from './dict.js';

const BASE = new URL('../vendor/', import.meta.url).href;
let ocrWorkerP = null;
let zxingReady = null;

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return res();
    const s = document.createElement('script');
    s.src = src; s.dataset.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src));
    document.head.appendChild(s);
  });
}

async function getZXing() {
  if (!zxingReady) {
    zxingReady = (async () => {
      await loadScript(BASE + 'zxing/zxing-reader.js');
      const wasmUrl = BASE + 'zxing/zxing_reader.wasm';
      window.ZXingWASM.prepareZXingModule({
        overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
        fireImmediately: true,
      });
      return window.ZXingWASM;
    })();
  }
  return zxingReady;
}

export async function getOCR(onProgress) {
  if (!ocrWorkerP) {
    ocrWorkerP = (async () => {
      await loadScript(BASE + 'tesseract/tesseract.min.js');
      const w = await window.Tesseract.createWorker(['kor', 'eng'], 1, {
        workerPath: BASE + 'tesseract/worker.min.js',
        corePath: BASE + 'tesseract/core',
        langPath: BASE + 'lang',
        workerBlobURL: false,
        gzip: true,
        cacheMethod: 'none', // 모델은 서비스워커 캐시로 오프라인 보관
        logger: m => onProgress && onProgress(m),
      });
      return w;
    })().catch(e => { ocrWorkerP = null; throw e; });
  }
  return ocrWorkerP;
}

// 사진을 리사이즈 → canvas
export async function loadImage(file, max) {
  const bmp = await createImageBitmap(file).catch(async () => {
    const url = URL.createObjectURL(file);
    const img = new Image(); img.src = url; await img.decode(); URL.revokeObjectURL(url); return img;
  });
  const w = bmp.width, h = bmp.height;
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

export function canvasToBlob(c, q = 0.82) {
  return new Promise(r => c.toBlob(r, 'image/jpeg', q));
}

// 정사각 썸네일(가운데 기준)
export async function makeThumb(file, size = 480) {
  const src = await loadImage(file, 1400);
  const s = Math.min(src.width, src.height);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
  ctx.drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, size, size);
  return canvasToBlob(c, 0.8);
}

export async function readBarcode(file) {
  try {
    const Z = await getZXing();
    const c = await loadImage(file, 1600);
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    const res = await Z.readBarcodes(data, { tryHarder: true, formats: ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'Code128', 'QRCode'], maxNumberOfSymbols: 1 });
    const ok = res.find(r => r.isValid && r.text);
    return ok ? ok.text : null;
  } catch (e) { console.warn('barcode', e); return null; }
}

function cleanWord(t) {
  return t.replace(/[|_~`^"“”‘’«»<>\[\]{}\\]/g, '').replace(/\s+/g, ' ').trim();
}
const hasLetters = t => /[가-힣A-Za-z]/.test(t);
const norm = t => t.toLowerCase().replace(/[\s\-·.]/g, '');

export async function readText(file, onProgress) {
  const worker = await getOCR(onProgress);
  const c = await loadImage(file, 1600);
  // 대비 향상 (그레이스케일)
  const ctx = c.getContext('2d');
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    g = Math.max(0, Math.min(255, (g - 128) * 1.35 + 128));
    d[i] = d[i + 1] = d[i + 2] = g;
  }
  ctx.putImageData(img, 0, 0);
  const { data } = await worker.recognize(c, {}, { blocks: true, text: true });
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const words = (l.words || []).filter(w => w.confidence >= 55).map(w => cleanWord(w.text)).filter(w => w.length >= 1 && hasLetters(w));
    if (!words.length) continue;
    // 한글 OCR은 글자마다 띄어 읽는 경우가 많아, 한 글자짜리 조각은 이웃과 붙임 ("주 방 세제" → "주방세제")
    const one = w => /^[가-힣]$/.test(w);
    let text = words[0];
    for (let i = 1; i < words.length; i++) text += (one(words[i]) || one(words[i - 1])) && /[가-힣]$/.test(text) && /^[가-힣]/.test(words[i]) ? words[i] : ' ' + words[i];
    lines.push({ text, height: l.bbox.y1 - l.bbox.y0, conf: l.confidence });
  }
  return { lines, full: data.text || '' };
}

// OCR 결과 → 이름/브랜드/카테고리 추정
export function analyze({ lines, full }, { knownBrands = [], categories = [] }) {
  const brands = [...new Set([...knownBrands, ...BRANDS])].filter(Boolean).sort((a, b) => b.length - a.length);
  const nfull = norm(full + ' ' + lines.map(l => l.text).join(' '));
  let brand = brands.find(b => norm(b).length >= 2 && nfull.includes(norm(b))) || '';
  if (!brand) { // "LG생활건강"에서 LG를 놓친 경우처럼, 영문 접두를 뺀 핵심 이름으로 다시 찾기
    const core = b => norm(b).replace(/^[a-z0-9&]+/, '');
    brand = brands.find(b => core(b).length >= 3 && core(b) !== norm(b) && nfull.includes(core(b))) || '';
  }

  const sorted = [...lines].filter(l => l.text.replace(/\s/g, '').length >= 2).sort((a, b) => b.height - a.height);
  let name = '';
  for (const l of sorted) {
    const t = brand ? l.text.replace(new RegExp(brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '').trim() : l.text;
    if (t.replace(/\s/g, '').length >= 2) { name = t; break; }
  }

  // 카테고리 점수
  let best = null, bestScore = 0;
  const tokens = new Set(nfull.split(/[^가-힣a-z0-9]+/));
  for (const c of categories) {
    let score = 0;
    for (const k of c.keywords || []) {
      const nk = norm(k);
      if (!nk) continue;
      if (nk.length === 1) { if (tokens.has(nk)) score += 1; }
      else if (nfull.includes(nk)) score += nk.length;
    }
    if (score > bestScore) { bestScore = score; best = c; }
  }

  const chips = [];
  const seen = new Set();
  for (const l of sorted) {
    for (const piece of [l.text, ...l.text.split(' ')]) {
      const k = norm(piece);
      if (k.length < 2 || seen.has(k) || piece.length > 30) continue;
      seen.add(k); chips.push(piece);
    }
  }
  return { name, brand, categoryId: best ? best.id : null, spec: parseSpec(full), chips: chips.slice(0, 24) };
}
