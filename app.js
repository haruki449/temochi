// てもち — 手持ちの服を見て、組み合わせを試すPWA
// データはすべて端末内（IndexedDB）に保存する
{
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const CATS = [
  // box: コーデ画面での配置 [左, 上, 幅, 高さ]（%）。al: 枠の中での寄せ方。z: 重なり順
  { id: 'outer', name: 'アウター', box: [1, 3, 38, 42], al: 'center', z: 1 },
  { id: 'tops', name: 'トップス', box: [25, 0, 50, 40], al: 'end', z: 3 },
  { id: 'bottoms', name: 'ボトムス', box: [27, 36, 46, 47], al: 'start', z: 2 },
  { id: 'shoes', name: '靴', box: [29, 83, 42, 16], al: 'start', z: 2 },
  { id: 'acc', name: '小物', box: [76, 4, 23, 26], al: 'center', z: 1 },
];
const catName = id => CATS.find(c => c.id === id)?.name ?? id;
const SEASONS = ['春', '夏', '秋', '冬'];
const PALETTE = [
  ['黒', '#1f1f1f'], ['白', '#f4f4f2'], ['グレー', '#8f8f8f'], ['ベージュ', '#d9c6a5'], ['茶', '#7a5230'],
  ['紺', '#1f2f55'], ['青', '#2f6fc6'], ['水色', '#8ec9ea'], ['緑', '#3f8f4f'], ['カーキ', '#7d7a4a'],
  ['黄', '#f2d13c'], ['オレンジ', '#ef7d2d'], ['赤', '#c62828'], ['ピンク', '#f2a7bf'], ['紫', '#7b4fa0'],
];
const NEUTRAL = new Set(['黒', '白', 'グレー', 'ベージュ', '茶', '紺']);
const hexOf = n => PALETTE.find(p => p[0] === n)?.[1] ?? '#999';
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const PAL_RGB = PALETTE.map(([n, h]) => [n, rgb(h)]);

// ---------- 設定（localStorage） ----------
const pref = {
  get(k, d) { try { const v = localStorage.getItem('temochi:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('temochi:' + k, JSON.stringify(v)); } catch {} },
};

// ---------- IndexedDB ----------
let dbp;
const db = () => dbp ||= new Promise((res, rej) => {
  const r = indexedDB.open('temochi', 1);
  r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('items', { keyPath: 'id' }); d.createObjectStore('outfits', { keyPath: 'id' }); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const getAll = s => tx(s, 'readonly', st => st.getAll());
const put = (s, v) => tx(s, 'readwrite', st => st.put(v));
const del = (s, id) => tx(s, 'readwrite', st => st.delete(id));
const clear = s => tx(s, 'readwrite', st => st.clear());

// ---------- 状態 ----------
let items = [], outfits = [];
const urls = new Map();
const imgUrl = (it, big) => {
  const k = it.id + (big ? ':i' : ':t');
  if (!urls.has(k)) urls.set(k, URL.createObjectURL(big ? it.img : it.thumb));
  return urls.get(k);
};
const dropUrls = id => { for (const k of [id + ':i', id + ':t']) { if (urls.has(k)) { URL.revokeObjectURL(urls.get(k)); urls.delete(k); } } };
const byId = id => items.find(i => i.id === id);

// ---------- 小物 ----------
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2400);
}
function lastWornText(it) {
  const d = it.worn?.at(-1);
  if (!d) return 'まだ着ていない';
  const days = Math.round((new Date(today()) - new Date(d)) / 864e5);
  return days === 0 ? '今日着た' : `${days}日前に着た`;
}
const dots = cs => (cs || []).map(c => `<span class="dot" style="background:${hexOf(c)}"></span>`).join('');

// ---------- 画像処理 ----------
function loadImg(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob), im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); res(im); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('画像を読み込めませんでした')); };
    im.src = u;
  });
}
function toCanvas(src, max) {
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const toBlob = (c, type = 'image/webp', q = 0.88) => new Promise(r => c.toBlob(r, type, q));
// 透明な余白を切り詰める
function trim(c) {
  const { width: w, height: h } = c;
  const d = c.getContext('2d').getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return c;
  const pad = Math.round(Math.max(w, h) * 0.02);
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return o;
}
function nearest(r, g, b) {
  let best = '', bd = Infinity;
  for (const [n, [R, G, B]] of PAL_RGB) {
    const rm = (r + R) / 2, dr = r - R, dg = g - G, db_ = b - B;
    const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db_ * db_;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}
// 主な色を最大2つ判定する（背景を消した画像は不透明部分、元写真は中央部分を見る）
function detectColors(c) {
  const N = 48, s = document.createElement('canvas'); s.width = s.height = N;
  const x = s.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, N, N);
  const d = x.getImageData(0, 0, N, N).data;
  let clear_ = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 128) clear_++;
  const alpha = clear_ > N * N * 0.05;
  const counts = new Map();
  for (let y = 0; y < N; y++) for (let xx = 0; xx < N; xx++) {
    if (!alpha && (xx < N * 0.22 || xx > N * 0.78 || y < N * 0.18 || y > N * 0.82)) continue;
    const i = (y * N + xx) * 4;
    if (alpha && d[i + 3] < 128) continue;
    const n = nearest(d[i], d[i + 1], d[i + 2]);
    counts.set(n, (counts.get(n) || 0) + 1);
  }
  const tot = [...counts.values()].reduce((a, b) => a + b, 0) || 1;
  return [...counts].sort((a, b) => b[1] - a[1]).filter(([, v], i) => i === 0 || v / tot > 0.22).slice(0, 2).map(([n]) => n);
}

// 背景除去（@imgly/background-removal を必要なときだけ読み込む）
const BG_URL = 'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm';
const BG_CFG = { model: 'isnet_quint8', output: { format: 'image/png' } };
let bgLib;
function loadBgLib() {
  if (!bgLib) bgLib = import(BG_URL).catch(e => { bgLib = null; throw e; });
  return bgLib;
}
async function removeBg(blob, onProg) {
  const m = await loadBgLib();
  const fn = m.removeBackground || m.default;
  return fn(blob, { ...BG_CFG, progress: (k, cur, tot) => onProg?.(k, cur, tot) });
}

// AIで切り抜いた結果を、元写真と同じ大きさのキャンバスで返す（手直しで位置を合わせるため）
async function autoCut(src, onProg) {
  const out = await loadImg(await removeBg(await toBlob(src, 'image/jpeg', 0.92), onProg));
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(out, 0, 0, c.width, c.height);
  return cleanAlpha(c);
}
// 背景除去で残った薄いもや（半透明の部分）を消し、ほぼ不透明な部分は不透明にする
function cleanAlpha(c) {
  const x = c.getContext('2d', { willReadFrequently: true }), im = x.getImageData(0, 0, c.width, c.height), d = im.data;
  let hit = false;
  for (let i = 3; i < d.length; i += 4) {
    const a = d[i];
    if (a < 170) { if (a) { d[i] = 0; hit = true; } }
    else if (a < 235) { d[i] = Math.min(255, Math.round((a - 170) / 65 * 255)); hit = true; }
  }
  if (hit) x.putImageData(im, 0, 0);
  return c;
}
// 写真の中の服本体の範囲と中心を測る（ハンガーのフックや垂れたタグのような細い部分は除く）
const DEF_LEN = { outer: 75, tops: 68, bottoms: 100, shoes: 27, acc: 30 };
function measure(c) {
  const N = 512, k = Math.min(1, N / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
  const s = document.createElement('canvas'); s.width = w; s.height = h;
  const x = s.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const rows = new Array(h).fill(0), cols = new Array(w).fill(0);
  for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) if (d[(y * w + xx) * 4 + 3] > 200) { rows[y]++; cols[xx]++; }
  const rmax = Math.max(...rows), cmax = Math.max(...cols), a = c.width / c.height;
  if (!rmax) return { y0: 0, y1: 1, x0: 0, x1: 1, cx: 0.5, a, v: 5 };
  const thick = v => v > rmax * 0.25;
  const y0 = rows.findIndex(thick), y1 = h - 1 - [...rows].reverse().findIndex(thick);
  const x0 = cols.findIndex(v => v > cmax * 0.2), x1 = w - 1 - [...cols].reverse().findIndex(v => v > cmax * 0.2);
  let sx = 0, n = 0;
  for (let y = y0; y <= y1; y++) if (thick(rows[y])) for (let xx = 0; xx < w; xx++) if (d[(y * w + xx) * 4 + 3] > 200) { sx += xx; n++; }
  const cx = n ? (sx / n + 0.5) / w : 0.5;
  // 1行の中で、基準の列に一番近いつながった部分 [始まり, 終わり]
  const run = (yy, ref) => {
    let best = null, xx = 0;
    while (xx < w) {
      if (d[(yy * w + xx) * 4 + 3] > 200) {
        const s = xx; while (xx < w && d[(yy * w + xx) * 4 + 3] > 200) xx++;
        const e = xx - 1, dist = ref < s ? s - ref : ref > e ? ref - e : 0;
        if (!best || dist < best.dist || (dist === best.dist && e - s > best.e - best.s)) best = { s, e, dist };
      } else xx++;
    }
    return best;
  };
  // 帯の中の各行で測り、中央値をとる
  const band = (f0, f1) => {
    const ya = Math.round(y0 + (y1 - y0) * f0), yb = Math.max(ya, Math.round(y0 + (y1 - y0) * f1));
    const cs = [], ws = [];
    for (let y = ya; y <= yb; y++) { if (!thick(rows[y])) continue; const r = run(y, cx * w); if (r) { cs.push((r.s + r.e + 1) / 2); ws.push(r.e - r.s + 1); } }
    const med = v => v.length ? v.sort((p, q) => p - q)[v.length >> 1] : null;
    return { c: med(cs), w: med(ws) };
  };
  const top = band(0.01, 0.07), body = band(0.8, 0.9);
  // 胴の幅：袖がくっついている行は広く出るので、下側の行のうち狭いほうの値をとる
  const torso = [];
  for (let y = Math.round(y0 + (y1 - y0) * 0.55); y <= Math.round(y0 + (y1 - y0) * 0.96); y++) { if (!thick(rows[y])) continue; const r = run(y, cx * w); if (r) torso.push({ w: r.e - r.s + 1, c: (r.s + r.e + 1) / 2 }); }
  torso.sort((p, q) => p.w - q.w);
  const t25 = torso[torso.length >> 2];
  // 肩の線：フードや襟より下で、身幅の8割以上に広がる最初の行
  let ys = y0;
  if (body.w) for (let y = y0; y <= y1; y++) { if (!thick(rows[y])) continue; const r = run(y, cx * w); if (r && r.e - r.s + 1 >= body.w * 0.8) { ys = y; break; } }
  return {
    y0: y0 / h, y1: (y1 + 1) / h, x0: x0 / w, x1: (x1 + 1) / w, cx, a, v: 5,
    ys: ys / h,                           // トップス・アウターの肩の線
    tx: top.c != null ? top.c / w : cx,   // 首元（ボトムスはウエスト）の中心
    tw: top.w != null ? top.w / w : 0,    // ボトムスのウエスト幅
    bw: t25 ? t25.w / w : 0,              // トップス・アウターの身幅
    bc: t25 ? t25.c / w : cx,             // 胴の中心
  };
}
// 切り抜き済みキャンバスから表示用の画像とサムネイルを作る。cmPerPx があれば実寸も出す
async function finalize(c, cmPerPx = 0) {
  const t = trim(cleanAlpha(c)), big = toCanvas(t, 900), small = toCanvas(t, 320), m = measure(t);
  const real = cmPerPx ? { w: t.width * cmPerPx, h: t.height * cmPerPx } : null;
  return { img: await toBlob(big), thumb: await toBlob(small), colors: detectColors(small), m, real };
}
// マーカーで測った寸法（cm）。丈は種類ごとの基準（靴は長さ）
const topY = (m, cat) => (cat === 'tops' || cat === 'outer') ? (m.ys ?? m.y0) : m.y0;
const mainLen = (m, real, cat) => real ? (cat === 'shoes' ? (m.x1 - m.x0) * real.w : (m.y1 - topY(m, cat)) * real.h) : 0;
function dimsText(it) {
  if (!it.real || !it.m) return '';
  const r = it.real, m = it.m, f = v => (Math.round(v * 2) / 2).toFixed(1) + 'cm';
  if (it.cat === 'shoes') return `長さ ${f((m.x1 - m.x0) * r.w)}`;
  if (it.cat === 'bottoms') return `総丈 ${f((m.y1 - m.y0) * r.h)}・ウエスト幅（平置き）${f(m.tw * r.w)}`;
  if (it.cat === 'acc') return `高さ ${f((m.y1 - m.y0) * r.h)}・幅 ${f((m.x1 - m.x0) * r.w)}`;
  return `着丈 ${f((m.y1 - topY(m, it.cat)) * r.h)}・身幅 ${f(m.bw * r.w)}`;
}

// ---------- 計測マーカー（ArUco） ----------
const markerCm = () => Math.max(1, Number(pref.get('markerCm', 10)) || 10); // 黒い四角の一辺（cm）
let arP;
function loadAruco() {
  const add = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('読み込めません: ' + src)); document.head.append(s); });
  if (!arP) arP = (window.AR ? Promise.resolve() : add('vendor/cv.js').then(() => add('vendor/aruco.js'))).then(() => window.AR).catch(e => { arP = null; throw e; });
  return arP;
}
// マーカーの4辺それぞれで縁を細かく探して直線を当てはめ、その交点を角にする（1px未満の精度）
function refineCorners(img, corners) {
  const { width: W, height: H, data: d } = img;
  const gray = (x, y) => {
    if (x < 0 || y < 0 || x >= W - 1 || y >= H - 1) return null;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
    const g = (xx, yy) => { const i = (yy * W + xx) * 4; return d[i + 3] < 128 ? 0 : (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114); };
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
  };
  const cx = corners.reduce((a, p) => a + p.x, 0) / 4, cy = corners.reduce((a, p) => a + p.y, 0) / 4;
  const lines = [];
  for (let i = 0; i < 4; i++) {
    const A = corners[i], B = corners[(i + 1) % 4];
    const len = Math.hypot(B.x - A.x, B.y - A.y), tx = (B.x - A.x) / len, ty = (B.y - A.y) / len;
    let nx = -ty, ny = tx;
    if ((A.x + B.x) / 2 * nx + (A.y + B.y) / 2 * ny < cx * nx + cy * ny) { nx = -nx; ny = -ny; } // 外向き
    const pts = [], N = Math.max(12, Math.round(len / 2)), R = Math.max(3, len * 0.06);
    for (let k = 1; k < N; k++) {
      const t = 0.12 + 0.76 * k / N, px = A.x + (B.x - A.x) * t, py = A.y + (B.y - A.y) * t;
      // 法線方向に明るさの変化が一番大きい所（黒→白の縁）を探す
      let best = -1, bs = 0; const prof = [];
      for (let s = -R; s <= R; s += 0.25) { const v = gray(px + nx * s, py + ny * s); prof.push(v); }
      if (prof.some(v => v === null)) continue;
      for (let j = 1; j < prof.length - 1; j++) { const gr = prof[j + 1] - prof[j - 1]; if (gr > best) { best = gr; bs = j; } }
      if (best < 20 || bs <= 1 || bs >= prof.length - 2) continue;
      const gm = prof[bs] - prof[bs - 2], g0 = prof[bs + 1] - prof[bs - 1], gp = prof[bs + 2] - prof[bs];
      const den = gm - 2 * g0 + gp, off = den ? 0.5 * (gm - gp) / den : 0; // 放物線で頂点を補間
      const s = -R + (bs + Math.max(-1, Math.min(1, off))) * 0.25;
      pts.push({ x: px + nx * s, y: py + ny * s });
    }
    if (pts.length < 6) return null;
    // 主成分で直線を当てはめる
    const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    let sxx = 0, sxy = 0, syy = 0; for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    lines.push({ x: mx, y: my, dx: Math.cos(ang), dy: Math.sin(ang) });
  }
  const out = [];
  for (let i = 0; i < 4; i++) {
    const L1 = lines[(i + 3) % 4], L2 = lines[i]; // 角 i は辺 i-1 と辺 i の交点
    const det = L1.dx * L2.dy - L1.dy * L2.dx; if (Math.abs(det) < 1e-6) return null;
    const t = ((L2.x - L1.x) * L2.dy - (L2.y - L1.y) * L2.dx) / det;
    out.push({ x: L1.x + L1.dx * t, y: L1.y + L1.dy * t });
  }
  // 元の角から大きく外れたら使わない
  return out.every((p, i) => Math.hypot(p.x - corners[i].x, p.y - corners[i].y) < 4) ? out : null;
}
// 写真からマーカーを探す。見つかれば、base キャンバス上の角の座標と1pxあたりのcmを返す
async function findMarker(im, baseW) {
  const AR = await loadAruco();
  const dc = toCanvas(im, 2000), k = baseW / dc.width;
  const det = new AR.Detector({ dictionaryName: 'ARUCO_MIP_36h12' });
  const img = dc.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, dc.width, dc.height);
  // 自分のマーカー（ID 0）だけを使う。柄物の服が別のマーカーに見えることがあるため、ずれの少ないものに限る
  const ms = det.detect(img).filter(m => m.id === 0 && m.hammingDistance <= 3);
  if (!ms.length) return null;
  const sides = c => [0, 1, 2, 3].map(i => Math.hypot(c[i].x - c[(i + 1) % 4].x, c[i].y - c[(i + 1) % 4].y));
  const mk = ms.map(m => ({ m, s: sides(m.corners) })).sort((p, q) => q.s.reduce((a, b) => a + b) - p.s.reduce((a, b) => a + b))[0];
  // 輪郭は境界のピクセルの中心を通るので、一辺が約1px短く出る。その分を足す
  // 輪郭は黒い縁のピクセルの位置で返るので、右・下側の角は1px内側に出る。ピクセルの外側の縁に合わせる
  const c0 = mk.m.corners, mc = { x: c0.reduce((a, p) => a + p.x, 0) / 4, y: c0.reduce((a, p) => a + p.y, 0) / 4 };
  const rough = c0.map(p => ({ x: p.x + 0.5 + 0.5 * Math.sign(p.x - mc.x), y: p.y + 0.5 + 0.5 * Math.sign(p.y - mc.y) }));
  const fine = refineCorners(img, rough) || rough;
  const corners = fine.map(p => ({ x: p.x * k, y: p.y * k }));
  const center = { x: corners.reduce((a, p) => a + p.x, 0) / 4, y: corners.reduce((a, p) => a + p.y, 0) / 4 };
  const side = sides(corners).reduce((a, b) => a + b) / 4;
  return {
    corners, center, side,
    cmPerPx: markerCm() / side,
    tilt: Math.max(...mk.s) / Math.min(...mk.s) > 1.8,
  };
}
// マーカー（と白い余白）を切り抜きから消す
function eraseMarker(c, mk) {
  const x = c.getContext('2d'), { x: cx, y: cy } = mk.center;
  x.save(); x.globalCompositeOperation = 'destination-out'; x.beginPath();
  mk.corners.forEach((p, i) => { const px = cx + (p.x - cx) * 1.7, py = cy + (p.y - cy) * 1.7; i ? x.lineTo(px, py) : x.moveTo(px, py); });
  x.closePath(); x.fill(); x.restore();
}
// 服から離れた小さな塊（マーカーの紙など）を消す。avoid の点を含む塊は必ず消す
function keepMain(c, avoid) {
  const G = 200, k = Math.min(1, G / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
  const s = document.createElement('canvas'); s.width = w; s.height = h;
  const sx = s.getContext('2d', { willReadFrequently: true }); sx.drawImage(c, 0, 0, w, h);
  const a = sx.getImageData(0, 0, w, h).data, lab = new Int32Array(w * h).fill(-1), area = [];
  for (let i = 0; i < w * h; i++) {
    if (lab[i] >= 0 || a[i * 4 + 3] < 128) continue;
    const id = area.length; let n = 0; const st = [i]; lab[i] = id;
    while (st.length) {
      const p = st.pop(); n++;
      const px = p % w, py = (p / w) | 0;
      for (const q of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1])
        if (q >= 0 && lab[q] < 0 && a[q * 4 + 3] >= 128) { lab[q] = id; st.push(q); }
    }
    area.push(n);
  }
  if (area.length < 2 && !avoid) return c;
  const bad = avoid ? lab[Math.min(h - 1, Math.round(avoid.y * k)) * w + Math.min(w - 1, Math.round(avoid.x * k))] : -1;
  const big = Math.max(0, ...area.filter((_, i) => i !== bad));
  const keep = area.map((n, i) => i !== bad && n >= big * 0.1);
  // 塊の境目で服の端を削らないよう、残す範囲を1マス広げる
  const ok = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (lab[i] >= 0 && keep[lab[i]]) {
    const px = i % w, py = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = px + dx, Y = py + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) ok[Y * w + X] = 1; }
  }
  const x = c.getContext('2d', { willReadFrequently: true }), im = x.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let y = 0; y < c.height; y++) {
    const gy = Math.min(h - 1, (y * k) | 0);
    for (let xx = 0; xx < c.width; xx++) if (!ok[gy * w + Math.min(w - 1, (xx * k) | 0)]) d[(y * c.width + xx) * 4 + 3] = 0;
  }
  x.putImageData(im, 0, 0);
  return c;
}
const hasAlpha = c => { const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4 * 7) if (d[i] < 250) return true; return false; };
const cloneCanvas = c => { const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; o.getContext('2d').drawImage(c, 0, 0); return o; };

// ズボンの向きを判定する。ウエスト側は1つの塊、裾側は2本の脚に分かれる。上にウエストが来る回転角を返す
function bottomsTurn(c) {
  const N = 200, k = Math.min(1, N / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
  const s = document.createElement('canvas'); s.width = w; s.height = h;
  const x = s.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, on = (xx, yy) => d[(yy * w + xx) * 4 + 3] > 160;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) if (on(xx, yy)) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  if (x1 < 0) return 0;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  // 線（行または列）の上で、ある程度の長さがある塊の数
  const runs = (horiz, pos) => {
    let n = 0, len = 0; const L = horiz ? bw : bh, min = L * 0.06;
    for (let i = 0; i < L; i++) {
      const v = horiz ? on(x0 + i, pos) : on(pos, y0 + i);
      if (v) len++; else { if (len >= min) n++; len = 0; }
    }
    if (len >= min) n++;
    return n;
  };
  const legsAt = (horiz, from, to) => { const c = []; for (let f = from; f <= to; f += 0.02) c.push(runs(horiz, Math.round(horiz ? y0 + bh * f : x0 + bw * f))); c.sort((p, q) => p - q); return c[c.length >> 1]; };
  if (bw > bh * 1.15) { // 横向き
    const L = legsAt(false, 0.06, 0.2), R = legsAt(false, 0.8, 0.94);
    if (L >= 2 && R === 1) return -90; // 右にウエスト → 左へ90°回す
    if (R >= 2 && L === 1) return 90;  // 左にウエスト → 右へ90°回す
    return 0;
  }
  const T = legsAt(true, 0.06, 0.2), B = legsAt(true, 0.8, 0.94);
  return T >= 2 && B === 1 ? 180 : 0; // 逆さま
}

// ---------- 傾き補正（射影変換） ----------
// 4組の対応点から、src→dst へ写す3×3のホモグラフィー行列を求める
function solveH(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return [...b.map((v, i) => v / A[i][i]), 1];
}
const applyH = (H, x, y) => { const w = H[6] * x + H[7] * y + H[8]; return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w, w }; };
// Hinv（出力→元画像）で画像を引き伸ばす（双線形補間）
function warp(src, Hinv, W, H) {
  const sw = src.width, sh = src.height;
  const s = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const ox = out.getContext('2d'), od = ox.createImageData(W, H), o = od.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const w = Hinv[6] * x + Hinv[7] * y + Hinv[8];
    const u = (Hinv[0] * x + Hinv[1] * y + Hinv[2]) / w, v = (Hinv[3] * x + Hinv[4] * y + Hinv[5]) / w;
    if (!(u >= 0 && v >= 0 && u <= sw - 1 && v <= sh - 1)) continue;
    const x0 = u | 0, y0 = v | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), fx = u - x0, fy = v - y0;
    const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4, j = (y * W + x) * 4;
    // 透明な部分の黒が縁に混ざらないよう、アルファを掛けてから補間する
    const wa = s[a + 3] * (1 - fx) * (1 - fy), wb = s[b + 3] * fx * (1 - fy), wc = s[c + 3] * (1 - fx) * fy, wd = s[d + 3] * fx * fy, al = wa + wb + wc + wd;
    o[j + 3] = al;
    if (al > 0) for (let k = 0; k < 3; k++) o[j + k] = (s[a + k] * wa + s[b + k] * wb + s[c + k] * wc + s[d + k] * wd) / al;
  }
  ox.putImageData(od, 0, 0);
  return out;
}
// 不透明な部分を囲む長方形
function alphaBox(c) {
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}
// マーカーが正方形に写るように、元写真と切り抜きの両方を真上から見た形に直す
function rectify(base, cut, mk) {
  const c = mk.corners, ctr = mk.center;
  // 角はマーカーに印刷された左上から時計回りの順で返る。それを画面の左上・右上・右下・左下に写せば、
  // マーカーの「上」が画面の上に来る（服の上をマーカーの上にそろえて置けば、どの向きで撮っても服が立つ）
  const h = mk.side / 2;
  const dst = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({ x: ctr.x + x * h, y: ctr.y + y * h }));
  const Hf = solveH(c, dst); if (!Hf) return null;
  // 服とマーカーが入る範囲を、変換後の座標で求める
  const box = alphaBox(cut); if (!box) return null;
  const pts = [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]].map(([x, y]) => applyH(Hf, x, y)).concat(dst.map(p => ({ ...p, w: 1 })));
  if (pts.some(p => !(p.w > 0) || !isFinite(p.x) || !isFinite(p.y))) return null; // 地平線を越えるほど傾いている
  const minX = Math.min(...pts.map(p => p.x)), maxX = Math.max(...pts.map(p => p.x)), minY = Math.min(...pts.map(p => p.y)), maxY = Math.max(...pts.map(p => p.y));
  const pad = Math.max(maxX - minX, maxY - minY) * 0.03;
  const bw = maxX - minX + pad * 2, bh = maxY - minY + pad * 2;
  const k = Math.min(1.5, 1600 / Math.max(bw, bh));
  const W = Math.max(1, Math.round(bw * k)), H = Math.max(1, Math.round(bh * k));
  const fin = dst.map(p => ({ x: (p.x - minX + pad) * k, y: (p.y - minY + pad) * k }));
  const Hinv = solveH(fin, c); if (!Hinv) return null;
  return {
    base: warp(base, Hinv, W, H), cut: warp(cut, Hinv, W, H),
    mk: { corners: fin, center: { x: (ctr.x - minX + pad) * k, y: (ctr.y - minY + pad) * k }, cmPerPx: markerCm() / (mk.side * k) },
  };
}

// マーカーで傾きと向きを直し、マーカー自体を切り抜きから消す
function applyMarker(base, cut, mk) {
  const r = rectify(base, cut, mk);
  if (r) { base = r.base; cut = r.cut; mk = { ...mk, ...r.mk }; }
  eraseMarker(cut, mk); keepMain(cut, mk.center);
  return { base, cut, mk };
}
// 登録済みの服を、元の写真に写っているマーカーで測り直す
async function remeasure(it) {
  if (!it.orig) throw new Error('元の写真が残っていません。撮り直して登録してください');
  const im = await loadImg(it.orig);
  let base = toCanvas(im, 1e5);
  let cut = it.cut ? toCanvas(await loadImg(it.cut), 1e5) : null;
  if (!cut) throw new Error('背景を消していない写真は測れません');
  if (cut.width !== base.width || cut.height !== base.height) { const c = document.createElement('canvas'); c.width = base.width; c.height = base.height; c.getContext('2d').drawImage(cut, 0, 0, c.width, c.height); cut = c; }
  let mk = await findMarker(im, base.width);
  if (!mk) throw new Error('写真の中にマーカーが見つかりません');
  ({ base, cut, mk } = applyMarker(base, cut, mk));
  if (it.cat === 'bottoms') { const deg = bottomsTurn(cut); if (deg) { base = rotateCanvas(base, deg); cut = rotateCanvas(cut, deg); } }
  const fin = await finalize(cloneCanvas(cut), mk.cmPerPx);
  const ml = mainLen(fin.m, fin.real, it.cat);
  return { orig: await toBlob(base, 'image/webp', 0.9), cut: await toBlob(cut), img: fin.img, thumb: fin.thumb, m: fin.m, real: fin.real, cmPerPx: mk.cmPerPx, mlen: ml, len: Math.round(ml * 2) / 2 };
}

async function processFile(file, useBg, onProg, cat) {
  const im = await loadImg(file);
  let base = toCanvas(im, 1280);
  let mk = null;
  try { mk = await findMarker(im, base.width); } catch (e) { console.warn(e); }
  let cut = null;
  if (useBg) {
    try { cut = await autoCut(base, onProg); }
    catch (e) { console.warn(e); toast('背景を消せなかったので、元の写真で登録します'); }
  } else if (hasAlpha(base)) cut = cloneCanvas(base); // すでに背景が透明な画像
  if (cut && mk) ({ base, cut, mk } = applyMarker(base, cut, mk));
  // ズボンが横向き・逆さまなら、自動で縦に直す
  if (cut && cat === 'bottoms') {
    const deg = bottomsTurn(cut);
    if (deg) { base = rotateCanvas(base, deg); cut = rotateCanvas(cut, deg); }
  }
  if (mk && !cut) toast('マーカーで測るには、背景を消して登録してください');
  else if (mk?.tilt) toast('かなり斜めから撮っているため、寸法の誤差が大きいかもしれません');
  const cmPerPx = cut && mk ? mk.cmPerPx : 0;
  const fin = await finalize(cut || base, cmPerPx);
  return { ...fin, cmPerPx, orig: await toBlob(base, 'image/webp', 0.9), cut: cut ? await toBlob(cut) : null };
}

// ---------- 画面切り替え ----------
const TITLES = { closet: 'クローゼット', coord: 'コーデを試す', outfits: '保存したコーデ', settings: '設定' };
let view = 'closet';
function show(v) {
  view = v;
  for (const s of $$('.view')) s.hidden = s.id !== 'v-' + v;
  for (const b of $$('#tabs button')) b.setAttribute('aria-current', String(b.dataset.v === v));
  $('#title').textContent = TITLES[v];
  $('#fab').hidden = !(v === 'closet');
  render();
  window.scrollTo(0, 0);
}
function render() {
  $('#count').textContent = view === 'outfits' ? `${outfits.length}件` : `${items.length}着`;
  if (view === 'closet') renderCloset();
  else if (view === 'coord') renderCoord();
  else if (view === 'outfits') renderOutfits();
  else renderSettings();
}

// ---------- クローゼット ----------
const f = { cat: 'all', color: '', season: '', sort: 'new' };
function fillFilters() {
  $('#fColor').innerHTML = '<option value="">色：すべて</option>' + PALETTE.map(([n]) => `<option value="${n}">${n}</option>`).join('');
  $('#fSeason').innerHTML = '<option value="">季節：すべて</option>' + SEASONS.map(s => `<option value="${s}">${s}</option>`).join('');
}
function renderCloset() {
  const chips = [{ id: 'all', name: 'すべて' }, ...CATS];
  $('#catChips').innerHTML = chips.map(c => {
    const n = c.id === 'all' ? items.length : items.filter(i => i.cat === c.id).length;
    return `<button class="chip" data-cat="${c.id}" aria-pressed="${f.cat === c.id}">${c.name} ${n}</button>`;
  }).join('');
  let list = items.filter(i =>
    (f.cat === 'all' || i.cat === f.cat) &&
    (!f.color || i.colors?.includes(f.color)) &&
    (!f.season || !i.seasons?.length || i.seasons.includes(f.season)));
  const lw = i => i.worn?.at(-1) || '';
  if (f.sort === 'new') list.sort((a, b) => b.created - a.created);
  if (f.sort === 'old') list.sort((a, b) => lw(a).localeCompare(lw(b)) || a.created - b.created);
  if (f.sort === 'most') list.sort((a, b) => (b.worn?.length || 0) - (a.worn?.length || 0));
  if (!items.length) {
    $('#grid').innerHTML = `<div class="empty" style="grid-column:1/-1"><b>まだ服がありません</b>右下の＋から、服の写真を撮るか選んで登録してください。何枚かまとめて選べます。</div>`;
    return;
  }
  if (!list.length) { $('#grid').innerHTML = `<div class="empty" style="grid-column:1/-1">条件に合う服がありません</div>`; return; }
  $('#grid').innerHTML = list.map(i => `
    <button class="card" data-id="${esc(i.id)}">
      <div class="ph"><img src="${imgUrl(i)}" alt="" loading="lazy"></div>
      <div class="nm">${dots(i.colors)}${esc(i.name || catName(i.cat))}</div>
      <div class="sm">${lastWornText(i)}</div>
    </button>`).join('');
}

// ---------- シート ----------
const sheet = $('#sheet');
function openSheet(html) {
  $('#sheetIn').innerHTML = html;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
const closeSheet = () => sheet.open && sheet.close();
sheet.addEventListener('click', e => { if (e.target === sheet || e.target.closest('.x')) closeSheet(); });
const head = t => `<h2>${t}<button class="x" aria-label="閉じる">×</button></h2>`;
const toggles = (name, list, on) => `<div class="chips" data-group="${name}">${list.map(v => `<button type="button" class="chip" data-val="${esc(v)}" aria-pressed="${on.includes(v)}">${esc(v)}</button>`).join('')}</div>`;
const colorToggles = on => `<div class="chips" data-group="colors" style="flex-wrap:wrap">${PALETTE.map(([n, h]) => `<button type="button" class="chip" data-val="${n}" aria-pressed="${on.includes(n)}"><span class="dot" style="background:${h}"></span>${n}</button>`).join('')}</div>`;
const radio = (name, on) => `<div class="chips" data-group="${name}" data-single>${CATS.map(c => `<button type="button" class="chip" data-val="${c.id}" aria-pressed="${c.id === on}">${c.name}</button>`).join('')}</div>`;
const groupVals = g => $$(`[data-group="${g}"] [aria-pressed=true]`, sheet).map(b => b.dataset.val);
sheet.addEventListener('click', e => {
  const b = e.target.closest('[data-group] .chip'); if (!b) return;
  const g = b.parentElement;
  if (g.hasAttribute('data-single')) for (const x of $$('.chip', g)) x.setAttribute('aria-pressed', 'false');
  b.setAttribute('aria-pressed', String(g.hasAttribute('data-single') || b.getAttribute('aria-pressed') !== 'true'));
});
// 二度押しで確定するボタン（confirm の代わり）
function armed(btn, label) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1'; const old = btn.textContent; btn.textContent = label;
  setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = old; } }, 3000);
  return false;
}

// 服の追加
function openAdd() {
  const cat = f.cat === 'all' ? 'tops' : f.cat;
  openSheet(`${head('服を追加')}
    <div class="field"><span class="lb">種類</span>${radio('cat', cat)}</div>
    <div class="field"><span class="lb">季節（選ばなければ通年）</span>${toggles('seasons', SEASONS, [])}</div>
    <p class="note field">サイズも測るときは、印刷した計測マーカーを服の横に置いて真上から撮ってください（設定画面から印刷できます）。</p>
    <label class="check field"><input type="checkbox" id="addBg" ${pref.get('bg', true) ? 'checked' : ''}> 背景を自動で消す</label>
    <div class="btns">
      <label class="btn pri" style="display:grid;place-items:center">カメラで撮る<input type="file" accept="image/*" capture="environment" id="addCam" hidden></label>
      <label class="btn" style="display:grid;place-items:center">写真から選ぶ<input type="file" accept="image/*" multiple id="addLib" hidden></label>
    </div>
    <div id="addStat" hidden><p class="note" id="addMsg"></p><div class="prog"><i id="addBar"></i></div></div>`);
  for (const id of ['addCam', 'addLib']) $('#' + id).addEventListener('change', e => addFiles([...e.target.files]));
}
let adding = false;
async function addFiles(files) {
  if (!files.length || adding) return;
  adding = true;
  const cat = groupVals('cat')[0] || 'tops', seasons = groupVals('seasons'), useBg = $('#addBg').checked;
  pref.set('bg', useBg);
  $('#addStat').hidden = false;
  for (const b of $$('.btns .btn', sheet)) b.style.pointerEvents = 'none';
  const msg = $('#addMsg'), bar = $('#addBar');
  const added = [];
  for (let n = 0; n < files.length; n++) {
    msg.textContent = `${files.length}枚中${n + 1}枚目を処理中…`;
    bar.style.width = (n / files.length * 100) + '%';
    try {
      const r = await processFile(files[n], useBg, (k, cur, tot) => {
        if (String(k).startsWith('fetch') && tot) msg.textContent = `AIモデルを読み込み中… ${Math.round(cur / tot * 100)}%`;
        else if (String(k).startsWith('compute')) msg.textContent = `${files.length}枚中${n + 1}枚目の背景を消しています…`;
      }, cat);
      const it = { id: uid(), name: '', cat, seasons, colors: r.colors, memo: '', created: Date.now() + n, worn: [], len: r.real ? Math.round(mainLen(r.m, r.real, cat) * 2) / 2 : 0, mlen: r.real ? mainLen(r.m, r.real, cat) : 0, m: r.m, real: r.real, cmPerPx: r.cmPerPx, img: r.img, thumb: r.thumb, orig: r.orig, cut: r.cut };
      await put('items', it);
      items.push(it); added.push(it);
    } catch (e) {
      console.error(e); toast(`${n + 1}枚目を登録できませんでした`);
    }
  }
  adding = false;
  bar.style.width = '100%';
  render();
  if (added.length === 1) openEdit(added[0].id);
  else { closeSheet(); if (added.length) toast(`${added.length}着を登録しました`); }
}

// ---------- 写真の向き ----------
// キャンバスを回す（はみ出さないよう、回した後の外接する大きさに広げる）
function rotateCanvas(c, deg) {
  const r = deg * Math.PI / 180, cs = Math.abs(Math.cos(r)), sn = Math.abs(Math.sin(r));
  const W = Math.max(1, Math.round(c.width * cs + c.height * sn)), H = Math.max(1, Math.round(c.width * sn + c.height * cs));
  const o = document.createElement('canvas'); o.width = W; o.height = H;
  const x = o.getContext('2d'); x.imageSmoothingQuality = 'high';
  x.translate(W / 2, H / 2); x.rotate(r); x.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}
// 服の画像一式（元写真・切り抜き・表示用）を同じ角度で回し、測り直す
async function rotateItem(it, deg) {
  const rot = async b => rotateCanvas(toCanvas(await loadImg(b), 1e5), deg);
  const v = {};
  const main = await rot(it.cut || it.orig || it.img);
  if (it.orig) v.orig = await toBlob(it.cut ? await rot(it.orig) : main, 'image/webp', 0.9);
  if (it.cut) v.cut = await toBlob(main);
  const fin = await finalize(cloneCanvas(main), it.cmPerPx || 0);
  Object.assign(v, { img: fin.img, thumb: fin.thumb, m: fin.m, real: fin.real });
  if (fin.real) { const ml = mainLen(fin.m, fin.real, it.cat); if (!it.len || Math.abs(it.len - (it.mlen || 0)) < 0.6) v.len = Math.round(ml * 2) / 2; v.mlen = ml; }
  return v;
}

// 丈の選択肢（標準の長さに掛ける倍率）。測らなくても選ぶだけで済むように
const SIZE_OPTS = {
  outer: [['短め', 0.85], ['普通', 1], ['長め', 1.25]],
  tops: [['短め', 0.88], ['普通', 1], ['長め', 1.12]],
  bottoms: [['ショート', 0.5], ['短め', 0.88], ['普通', 1], ['長め', 1.06]],
  shoes: [['小さめ', 0.93], ['普通', 1], ['大きめ', 1.07]],
  acc: [['小さめ', 0.7], ['普通', 1], ['大きめ', 1.4]],
};
const sizeChips = (cat, len, m) => `<div class="chips" data-group="size" data-single style="flex-wrap:wrap"><button type="button" class="chip" data-val="" aria-pressed="${!len}">自動（約${Math.round(autoLen(m, cat))}cm）</button>${SIZE_OPTS[cat].map(([n, f]) => { const v = Math.round(DEF_LEN[cat] * f * 2) / 2; return `<button type="button" class="chip" data-val="${v}" aria-pressed="${!!len && Math.abs(v - len) < 0.6}">${n}</button>`; }).join('')}</div>`;
// 服の編集
function openEdit(id) {
  const it = byId(id); if (!it) return;
  openSheet(`${head('服の詳細')}
    <div class="big"><img id="eImg" src="${imgUrl(it, true)}" alt=""></div>
    <div class="field rot">
      <button class="btn" id="rotL" aria-label="左に90°回す">↺ 左に90°</button>
      <button class="btn" id="rotR" aria-label="右に90°回す">↻ 右に90°</button>
      <label class="fine">傾きの微調整 <span id="rotV">0°</span><input type="range" id="rotF" min="-30" max="30" step="1" value="0"></label>
    </div>
    <button class="btn field" id="eCut" style="width:100%">切り抜きを手直し（消しゴム・復元）</button>
    <div class="field"><label for="eName">名前</label><input type="text" id="eName" value="${esc(it.name)}" placeholder="${esc(catName(it.cat))}"></div>
    <div class="field"><span class="lb">種類</span>${radio('cat', it.cat)}</div>
    <div class="field"><span class="lb">色（自動判定。違えば直してください）</span>${colorToggles(it.colors || [])}</div>
    <div class="field"><span class="lb">季節（選ばなければ通年）</span>${toggles('seasons', SEASONS, it.seasons || [])}</div>
    <div class="field"><span class="lb">丈・大きさ（コーデ画面で使います）</span>${it.real ? `<p class="measured">マーカーで測った寸法：${dimsText(it)}</p>` : ''}${it.orig && it.cut ? `<button type="button" class="btn field" id="eRemeasure" style="width:100%">マーカーで測り直す</button>` : ''}<div id="eSizeBox" ${it.real ? 'hidden' : ''}>${sizeChips(it.cat, it.len, it.m)}</div>
      <details class="note"><summary>cmで細かく指定する</summary>
        <input type="number" inputmode="decimal" id="eLen" min="1" max="300" step="0.5" value="${it.len || ''}" placeholder="例 ${DEF_LEN[it.cat]}" style="margin-top:6px">
        <p>トップス・アウターは着丈（襟の付け根から裾）、ボトムスは総丈、靴はサイズ。</p></details></div>
    <div class="field"><label for="eMemo">メモ</label><textarea id="eMemo" placeholder="買った店、サイズなど">${esc(it.memo)}</textarea></div>
    <p class="note field">着た回数 ${it.worn?.length || 0}回 · ${lastWornText(it)}</p>
    <div class="btns field"><button class="btn pri" id="eSave">保存</button><button class="btn" id="eWear">今日着た</button></div>
    <div class="btns"><button class="btn" id="eCoord">これでコーデを組む</button><button class="btn warn" id="eDel">削除</button></div>`);
  $('#eSizeBox').addEventListener('click', e => { const b = e.target.closest('[data-val]'); if (b) $('#eLen').value = b.dataset.val; });
  let shownCat = it.cat;
  $('[data-group=cat]', sheet).addEventListener('click', () => setTimeout(() => {
    const c = groupVals('cat')[0] || it.cat; if (c === shownCat) return;
    shownCat = c; $('#eLen').value = c === it.cat ? it.len || '' : ''; $('#eLen').placeholder = '例 ' + DEF_LEN[c]; $('#eSizeBox').innerHTML = sizeChips(c, Number($('#eLen').value), it.m);
  }));
  const collect = () => ({ ...it, name: $('#eName').value.trim(), cat: groupVals('cat')[0] || it.cat, colors: groupVals('colors'), seasons: groupVals('seasons'), memo: $('#eMemo').value, len: Number($('#eLen').value) || 0 });
  // 向きの変更は保存するときにまとめて画像へ反映する（それまではプレビューだけ回す）
  let quarter = 0;
  const rotDeg = () => quarter * 90 + Number($('#rotF').value);
  const preview = () => { const d = rotDeg(); $('#rotV').textContent = `${Number($('#rotF').value)}°`; $('#eImg').style.transform = `rotate(${d}deg)`; $('#eImg').style.maxWidth = quarter % 2 ? '220px' : ''; };
  $('#rotL').onclick = () => { quarter = (quarter + 3) % 4; preview(); };
  $('#rotR').onclick = () => { quarter = (quarter + 1) % 4; preview(); };
  $('#rotF').oninput = preview;
  const save = async v => {
    const d = rotDeg();
    if (d % 360) {
      toast('向きを変えています…');
      Object.assign(v, await rotateItem(it, d));
      dropUrls(it.id); quarter = 0; $('#rotF').value = 0;
    }
    await put('items', v); Object.assign(it, v); render();
  };
  $('#eCut').onclick = async () => { await save(collect()); openCutout(it.id); };
  if ($('#eRemeasure')) $('#eRemeasure').onclick = async e => {
    const b = e.currentTarget; b.disabled = true; b.textContent = '測り直しています…';
    try {
      await save(collect());
      const v = await remeasure(it);
      await put('items', { ...it, ...v }); Object.assign(it, v); dropUrls(it.id); render();
      toast('測り直しました'); openEdit(it.id);
    } catch (err) { console.warn(err); toast(err.message || '測り直せませんでした'); b.disabled = false; b.textContent = 'マーカーで測り直す'; }
  };
  $('#eSave').onclick = async () => { await save(collect()); closeSheet(); toast('保存しました'); };
  $('#eWear').onclick = async () => { const v = collect(); if (v.worn.at(-1) !== today()) v.worn = [...v.worn, today()]; await save(v); closeSheet(); toast('今日着た服として記録しました'); };
  $('#eCoord').onclick = async () => { await save(collect()); coord.sel[it.cat] = it.id; pref.set('sel', coord.sel); closeSheet(); show('coord'); };
  $('#eDel').onclick = async e => {
    if (!armed(e.currentTarget, 'もう一度押すと削除')) return;
    await del('items', it.id); items = items.filter(x => x !== it); dropUrls(it.id);
    for (const c of CATS) if (coord.sel[c.id] === it.id) delete coord.sel[c.id];
    closeSheet(); render(); toast('削除しました');
  };
}

// ---------- 切り抜きの手直し（消しゴム・復元） ----------
async function openCutout(id) {
  const it = byId(id); if (!it) return;
  // 以前のバージョンで登録した服は元写真がないので、今の切り抜きを基準にする
  const origBlob = it.orig || it.img;
  const origImg = await loadImg(origBlob);
  const baseImg = await loadImg(it.cut || origBlob);
  const W = origImg.naturalWidth, H = origImg.naturalHeight;
  const underUrl = URL.createObjectURL(origBlob);
  const st = { mode: 'erase', size: pref.get('brush', 28), zoom: 1, undo: [], drawing: null };
  openSheet(`${head('切り抜きを手直し')}
    <div class="chips" data-group="mode" data-single>
      <button type="button" class="chip" data-val="erase" aria-pressed="true">消しゴム</button>
      <button type="button" class="chip" data-val="restore" aria-pressed="false">復元</button>
      <button type="button" class="chip" data-val="move" aria-pressed="false">移動</button>
    </div>
    <div class="cutwrap" id="cutWrap"><div class="cutin" id="cutIn"><img id="cutUnder" src="${underUrl}" alt=""><canvas id="cutCv" width="${W}" height="${H}"></canvas></div><div class="brush" id="brush"></div></div>
    <p class="note" id="cutHint">なぞった所を消します。拡大したときは「移動」で位置を動かせます。</p>
    <div class="sliders">
      <label>太さ<input type="range" id="cutSize" min="6" max="90" value="${st.size}"></label>
      <label>拡大<input type="range" id="cutZoom" min="1" max="4" step="0.25" value="1"></label>
    </div>
    <div class="btns field"><button class="btn" id="cutUndo" disabled>1つ戻す</button><button class="btn" id="cutAi">AIで切り抜き直す</button></div>
    <div class="btns"><button class="btn" id="cutBack">やめる</button><button class="btn pri" id="cutSave">保存</button></div>`);
  const cv = $('#cutCv'), ctx = cv.getContext('2d', { willReadFrequently: true });
  const wrap = $('#cutWrap'), inner = $('#cutIn'), under = $('#cutUnder'), brush = $('#brush');
  ctx.drawImage(baseImg, 0, 0, W, H);
  const HINT = { erase: 'なぞった所を消します。拡大したときは「移動」で位置を動かせます。', restore: '薄く見えている元の写真を、なぞった所だけ戻します。', move: '指で動かして、拡大した位置を変えられます。' };
  const fit = () => {
    const maxH = Math.min(window.innerHeight * 0.52, 520), w = Math.min(wrap.clientWidth, maxH * W / H);
    inner.style.width = (w * st.zoom) + 'px';
  };
  const setMode = m => {
    st.mode = m;
    under.style.opacity = m === 'restore' ? '0.35' : '0';
    cv.style.touchAction = m === 'move' ? 'auto' : 'none';
    wrap.style.touchAction = m === 'move' ? 'auto' : 'none';
    $('#cutHint').textContent = HINT[m];
  };
  fit(); setMode('erase');
  $('[data-group=mode]', sheet).addEventListener('click', e => { const b = e.target.closest('[data-val]'); if (b) setMode(b.dataset.val); });
  $('#cutSize').oninput = e => { st.size = Number(e.target.value); pref.set('brush', st.size); };
  $('#cutZoom').oninput = e => {
    const cx = (wrap.scrollLeft + wrap.clientWidth / 2) / inner.clientWidth, cy = (wrap.scrollTop + wrap.clientHeight / 2) / inner.clientHeight;
    st.zoom = Number(e.target.value); fit();
    wrap.scrollLeft = cx * inner.clientWidth - wrap.clientWidth / 2; wrap.scrollTop = cy * inner.clientHeight - wrap.clientHeight / 2;
  };
  const snapshot = () => { st.undo.push(ctx.getImageData(0, 0, W, H)); if (st.undo.length > 12) st.undo.shift(); $('#cutUndo').disabled = false; };
  const toCv = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height, W / r.width]; };
  const dab = (x, y, r) => {
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    if (st.mode === 'erase') { ctx.globalCompositeOperation = 'destination-out'; ctx.fill(); }
    else { ctx.clip(); ctx.drawImage(origImg, 0, 0, W, H); }
    ctx.restore();
  };
  const showBrush = e => {
    const r = wrap.getBoundingClientRect(), d = st.size;
    brush.style.cssText = `display:block;width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  };
  cv.addEventListener('pointerdown', e => {
    if (st.mode === 'move' || st.drawing) return;
    e.preventDefault(); cv.setPointerCapture(e.pointerId);
    snapshot();
    const [x, y, k] = toCv(e); st.drawing = { id: e.pointerId, x, y };
    dab(x, y, st.size / 2 * k); showBrush(e);
  });
  cv.addEventListener('pointermove', e => {
    if (st.mode !== 'move' && e.pointerType === 'mouse') showBrush(e);
    if (!st.drawing || e.pointerId !== st.drawing.id) return;
    const [x, y, k] = toCv(e), r = st.size / 2 * k, p = st.drawing;
    const n = Math.max(1, Math.ceil(Math.hypot(x - p.x, y - p.y) / (r / 3)));
    for (let i = 1; i <= n; i++) dab(p.x + (x - p.x) * i / n, p.y + (y - p.y) * i / n, r);
    st.drawing = { id: p.id, x, y }; showBrush(e);
  });
  const end = e => { if (st.drawing && e.pointerId === st.drawing.id) { st.drawing = null; if (e.pointerType !== 'mouse') brush.style.display = 'none'; } };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', () => { if (!st.drawing) brush.style.display = 'none'; });
  $('#cutUndo').onclick = () => { const d = st.undo.pop(); if (d) ctx.putImageData(d, 0, 0); $('#cutUndo').disabled = !st.undo.length; };
  $('#cutAi').onclick = async e => {
    const b = e.currentTarget, label = b.textContent; b.disabled = true;
    try {
      const src = document.createElement('canvas'); src.width = W; src.height = H; src.getContext('2d').drawImage(origImg, 0, 0, W, H);
      const out = await autoCut(src, (k, cur, tot) => { b.textContent = String(k).startsWith('fetch') && tot ? `AIモデル読み込み中 ${Math.round(cur / tot * 100)}%` : '切り抜き中…'; });
      snapshot(); ctx.clearRect(0, 0, W, H); ctx.drawImage(out, 0, 0);
    } catch (err) { console.warn(err); toast('AIで切り抜けませんでした。通信状態を確認してください'); }
    b.textContent = label; b.disabled = false;
  };
  const leave = () => { URL.revokeObjectURL(underUrl); openEdit(it.id); };
  $('#cutBack').onclick = leave;
  $('#cutSave').onclick = async e => {
    e.currentTarget.disabled = true;
    const fin = await finalize(cv, it.cmPerPx || 0);
    const v = { ...it, orig: origBlob, cut: await toBlob(cv), img: fin.img, thumb: fin.thumb, m: fin.m, real: fin.real };
    if (fin.real) { const ml = mainLen(fin.m, fin.real, it.cat); if (!it.len || Math.abs(it.len - (it.mlen || 0)) < 0.6) v.len = Math.round(ml * 2) / 2; v.mlen = ml; }
    await put('items', v); dropUrls(it.id); Object.assign(it, v);
    render(); toast('切り抜きを保存しました'); leave();
  };
}

// ---------- コーデ ----------
// 写真の中の服本体を測り、実寸（cm）で人の体の位置に重ねて表示する
const coord = { sel: pref.get('sel', {}), lock: {}, season: '' };
const inSeason = i => !coord.season || !i.seasons?.length || i.seasons.includes(coord.season);
const look = { ov: pref.get('ov', 10), tuck: pref.get('tuck', false) };
// 舞台の座標（cm）。y=0 が肩の線、縦172cm・横129cm（縦横比 4:3）
const ST = { top: -14, h: 172, w: 129 };
const waistY = () => 56 - look.ov;
// 写真の形から丈を出す。丈と身幅（ボトムスはウエスト幅）の比を使う
// 商品写真や平置きで比は大きく違うので、トップス・アウターは比の差をゆるめ（平方根）、長ズボンはどれも100cm前後に寄せる
const BASE_LEN = { tops: [66, 45, 80], outer: [75, 55, 115] }; // [比が1.6のときの丈, 最小, 最大]
function autoLen(m, cat) {
  const w = cat === 'bottoms' ? m?.tw : m?.bw;
  if (!(cat === 'bottoms' || BASE_LEN[cat]) || !w) return DEF_LEN[cat];
  const r = (m.y1 - topY(m, cat)) / (w * m.a);
  let L;
  if (cat === 'bottoms') L = Math.max(35, Math.min(106, r <= 2 ? 40 * r : 80 + (r - 2) * 22));
  else {
    const [base, lo, hi] = BASE_LEN[cat];
    // キャミソールなどは肩の線が胸の位置になるので、身幅が広くなりすぎない丈に抑える
    L = Math.min(Math.max(lo, Math.min(hi, base * Math.sqrt(r / 1.6))), r * (cat === 'outer' ? 65 : 55));
  }
  return Math.round(L * 2) / 2;
}
// 丈：手で選んだ値 → マーカーの実測 → 写真の形からの推定
const lenOf = (it, cat) => !it ? DEF_LEN[cat] : it.len || (it.real && mainLen(it.m, it.real, cat)) || autoLen(it.m, cat);
// ボトムスのウエストの高さ。短いトップスでも間が空かないようにする
function waistAt(sel) {
  const top = byId(sel.tops);
  if (!top) return waistY();
  const b = placeCm(top, 'tops', sel);
  return Math.min(waistY(), b.t + b.h * (top.m?.y1 ?? 1) - 4);
}
const floorY = sel => waistAt(sel) + lenOf(byId(sel.bottoms), 'bottoms') + 8;
const zOf = cat => ({ outer: 5, acc: 5, tops: look.tuck ? 2 : 3, bottoms: look.tuck ? 3 : 2, shoes: 1 })[cat];
// 服1着の位置と大きさ（cm）
function placeCm(it, cat, sel) {
  const m = it.m || { y0: 0, y1: 1, x0: 0, x1: 1, cx: 0.5, a: 1 };
  const L = lenOf(it, cat), yt = topY(m, cat);
  let H, W;
  if (it.real) { const ml = mainLen(m, it.real, cat), f = it.len && ml ? it.len / ml : 1; H = it.real.h * f; W = it.real.w * f; } // マーカーで測った実寸
  else if (cat === 'shoes') { W = L / Math.max(0.05, m.x1 - m.x0); H = W / m.a; } // 靴は横幅が足の長さ
  else { H = L / Math.max(0.05, m.y1 - yt); W = H * m.a; }
  let cx = ST.w / 2, top;
  if (cat === 'outer' || cat === 'acc') {
    const s = cat === 'outer' ? 0.5 : 0.6; H *= s; W *= s;
    cx = ST.w * (cat === 'outer' ? 0.17 : 0.85); top = -10 - m.y0 * H;
  } else if (cat === 'tops') top = -yt * H; // 肩の線を y=0 に
  else if (cat === 'bottoms') top = waistAt(sel) - m.y0 * H;
  else top = floorY(sel) - m.y1 * H;
  // トップス・アウターは胴の中心、ボトムスはウエストの中心をそろえる
  const ax = cat === 'bottoms' ? (m.tx ?? m.cx) : cat === 'tops' || cat === 'outer' ? (m.bc ?? m.tx ?? m.cx) : m.cx;
  return { l: cx - ax * W, t: top, w: W, h: H };
}
// 選んだ服がちょうど収まる表示範囲（cm、縦横比 3:4）
function viewOf(sel) {
  const bx = CATS.map(c => { const it = byId(sel[c.id]); return it && placeCm(it, c.id, sel); }).filter(Boolean);
  if (!bx.length) return { x: 0, y: ST.top, w: ST.w, h: ST.h };
  let x0 = Math.min(...bx.map(b => b.l)), x1 = Math.max(...bx.map(b => b.l + b.w));
  let y0 = Math.min(...bx.map(b => b.t)), y1 = Math.max(...bx.map(b => b.t + b.h));
  const pad = Math.max(x1 - x0, y1 - y0) * 0.05;
  let w = x1 - x0 + pad * 2, h = Math.max(70, y1 - y0 + pad * 2);
  if (w / h > 0.75) h = w / 0.75; else w = h * 0.75;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}
let vpNow = { x: 0, y: ST.top, w: ST.w, h: ST.h };
const boxCss = (b, vp) => ({ left: `${((b.l - vp.x) / vp.w * 100).toFixed(2)}%`, top: `${((b.t - vp.y) / vp.h * 100).toFixed(2)}%`, width: `${(b.w / vp.w * 100).toFixed(2)}%`, height: `${(b.h / vp.h * 100).toFixed(2)}%` });
// 裾をインするときは、ウエストより下の胴の部分だけを隠す（横に下がる袖は残す）
function tuckClip(it, cat, sel, b) {
  const m = it.m;
  if (cat !== 'tops' || !look.tuck || !byId(sel.bottoms) || !m?.bw) return 'none';
  const pct = v => (Math.max(0, Math.min(1, v)) * 100).toFixed(2) + '%';
  const y = pct((waistAt(sel) + 3 - b.t) / b.h), l = pct((m.bc ?? m.cx) - m.bw / 2 - 0.02), r = pct((m.bc ?? m.cx) + m.bw / 2 + 0.02);
  return `polygon(0 0,100% 0,100% 100%,${r} 100%,${r} ${y},${l} ${y},${l} 100%,0 100%)`;
}
function figStyle(it, cat, sel, vp) { const b = placeCm(it, cat, sel); return { ...boxCss(b, vp), clipPath: tuckClip(it, cat, sel, b) }; }
const place = (it, cat, sel, vp) => { const c = figStyle(it, cat, sel, vp); return `left:${c.left};top:${c.top};width:${c.width};height:${c.height};clip-path:${c.clipPath};z-index:${zOf(cat)}`; };
const figHTML = (cat, sel, vp) => { const it = byId(sel[cat]); return it ? `<img class="fig" data-cat="${cat}" src="${imgUrl(it, true)}" style="${place(it, cat, sel, vp)}" alt="${esc(it.name || catName(cat))}" draggable="false">` : ''; };
const laneCats = () => CATS.map(c => ({ ...c, list: items.filter(i => i.cat === c.id && inSeason(i)).sort((a, b) => b.created - a.created) })).filter(c => c.list.length);
const LOCK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
function renderCoord() {
  $('#coordSeason').innerHTML = ['', ...SEASONS].map(s => `<button class="chip" data-season="${s}" aria-pressed="${coord.season === s}">${s || '通年'}</button>`).join('');
  $('#ov').value = look.ov; $('#tuck').setAttribute('aria-pressed', String(look.tuck));
  if (!items.length) {
    $('#stage').innerHTML = `<div class="empty"><b>服を登録すると組み合わせを試せます</b>クローゼットの＋から追加してください。</div>`;
    $('#lanectl').innerHTML = ''; $('#palette').innerHTML = ''; return;
  }
  const cats = laneCats();
  // まだ選んだことのない段は、トップス・ボトムス・靴だけ最初の服を入れておく
  for (const c of cats) if (coord.sel[c.id] === undefined && ['tops', 'bottoms', 'shoes'].includes(c.id)) coord.sel[c.id] = c.list[0].id;
  drawStage();
  $('#lanectl').innerHTML = cats.map(c => `
    <div class="lc" data-cat="${c.id}">
      <span class="ln">${c.name}<small class="pos"></small></span>
      <button class="mini" data-step="-1" aria-label="${c.name}の前の服">‹</button>
      <button class="mini" data-step="1" aria-label="${c.name}の次の服">›</button>
      <button class="mini lk" data-lock="${c.id}" aria-pressed="${!!coord.lock[c.id]}" aria-label="${c.name}を固定（シャッフルで変えない）">${LOCK}</button>
    </div>`).join('');
  for (const c of cats) showPos(c.id);
  renderPalette();
}
function drawStage() {
  const st = $('#stage'); if (!st) return;
  vpNow = viewOf(coord.sel);
  st.innerHTML = laneCats().map(c => figHTML(c.id, coord.sel, vpNow)).join('');
}
function showPos(cat) {
  const p = $(`.lc[data-cat="${cat}"] .pos`); if (!p) return;
  const list = items.filter(i => i.cat === cat && inSeason(i)).sort((a, b) => b.created - a.created);
  const i = list.findIndex(x => x.id === coord.sel[cat]);
  p.textContent = i < 0 ? 'なし' : `${i + 1}/${list.length}`;
}
// 1段だけ入れ替える（左右にスライドして切り替わる）
function swapCat(cat, dir) {
  const st = $('#stage'), W = st.clientWidth;
  const old = $(`.fig[data-cat="${cat}"]:not(.leaving)`, st);
  if (old) {
    old.classList.add('leaving');
    old.style.transition = 'translate .22s ease, opacity .22s';
    old.style.translate = `${-dir * W}px 0`; old.style.opacity = '0';
    setTimeout(() => old.remove(), 240);
  }
  // 表示範囲が変わるので、残っている服もなめらかに動かす
  vpNow = viewOf(coord.sel);
  for (const el of $$('.fig:not(.leaving)', st)) {
    const c = el.dataset.cat, it = byId(coord.sel[c]); if (!it) continue;
    el.style.transition = 'left .25s ease, top .25s ease, width .25s ease, height .25s ease';
    Object.assign(el.style, figStyle(it, c, coord.sel, vpNow));
  }
  const html = figHTML(cat, coord.sel, vpNow);
  if (html) {
    st.insertAdjacentHTML('beforeend', html);
    const n = st.lastElementChild;
    n.style.translate = `${dir * W}px 0`; n.style.opacity = '0';
    n.getBoundingClientRect();
    n.style.transition = 'translate .22s ease, opacity .22s';
    n.style.translate = '0 0'; n.style.opacity = '1';
  }
  showPos(cat); renderPalette();
}
function stepCat(cat, d) {
  const ids = ['', ...items.filter(i => i.cat === cat && inSeason(i)).sort((a, b) => b.created - a.created).map(i => i.id)];
  if (ids.length < 2) return;
  const i = Math.max(0, ids.indexOf(coord.sel[cat] || ''));
  coord.sel[cat] = ids[(i + d + ids.length) % ids.length];
  pref.set('sel', coord.sel);
  swapCat(cat, d);
}
// 指を置いた位置から、どの段を動かすか決める
function zoneAt(e) {
  const st = $('#stage'), r = st.getBoundingClientRect();
  const x = vpNow.x + (e.clientX - r.left) / r.width * vpNow.w, y = vpNow.y + (e.clientY - r.top) / r.height * vpNow.h;
  const has = id => items.some(i => i.cat === id && inSeason(i));
  for (const id of ['outer', 'acc']) {
    const el = $(`.fig[data-cat="${id}"]:not(.leaving)`, st);
    if (el) { const b = el.getBoundingClientRect(); if (e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom) return id; }
  }
  if (has('outer') && x < ST.w * 0.3 && y < 24) return 'outer';
  if (has('acc') && x > ST.w * 0.7 && y < 24) return 'acc';
  const w = waistY(), fl = floorY(coord.sel);
  if (y < w + 8) return has('tops') ? 'tops' : null;
  if (y < fl - 14) return has('bottoms') ? 'bottoms' : null;
  return has('shoes') ? 'shoes' : null;
}
function currentItems() { return CATS.map(c => byId(coord.sel[c.id])).filter(Boolean); }
function renderPalette() {
  const cur = currentItems();
  const cols = [...new Set(cur.flatMap(i => i.colors || []))];
  const accents = cols.filter(c => !NEUTRAL.has(c));
  let hint = '';
  if (cols.length) hint = accents.length >= 3 ? ' · 差し色が多め。1〜2色に絞ると落ち着きます' : accents.length === 0 ? ' · 落ち着いた配色' : ' · まとまりのある配色';
  $('#palette').innerHTML = cols.length ? `使っている色 ${cols.map(c => `<span>${dots([c])}${c}</span>`).join(' ')}${hint}` : '服を左右にスワイプして選んでください';
}
function shuffle() {
  for (const c of CATS) {
    if (coord.lock[c.id]) continue;
    const list = items.filter(i => i.cat === c.id && inSeason(i));
    if (!list.length) continue;
    const optional = c.id === 'outer' || c.id === 'acc';
    if (optional && Math.random() < 0.4) coord.sel[c.id] = '';
    else coord.sel[c.id] = list[Math.floor(Math.random() * list.length)].id;
  }
  pref.set('sel', coord.sel);
  drawStage(); for (const c of CATS) showPos(c.id);
  renderPalette();
}
function sameOutfit(o) {
  const a = Object.entries(o.items).filter(([, v]) => v).sort().join();
  const b = Object.entries(coord.sel).filter(([, v]) => byId(v)).sort().join();
  return a === b;
}
async function wearCoord() {
  const cur = currentItems();
  if (!cur.length) return toast('服が選ばれていません');
  const d = today();
  for (const it of cur) if (it.worn?.at(-1) !== d) { it.worn = [...(it.worn || []), d]; await put('items', it); }
  for (const o of outfits) if (sameOutfit(o) && o.worn?.at(-1) !== d) { o.worn = [...(o.worn || []), d]; await put('outfits', o); }
  toast(`${cur.length}着を今日着た服として記録しました`);
}
function openSaveOutfit() {
  if (!currentItems().length) return toast('服が選ばれていません');
  const dup = outfits.find(sameOutfit);
  openSheet(`${head('コーデを保存')}
    ${dup ? `<p class="note field">同じ組み合わせが「${esc(dup.name)}」として保存済みです。</p>` : ''}
    <div class="field"><label for="oName">名前</label><input type="text" id="oName" value="コーデ ${outfits.length + 1}"></div>
    <div class="field"><span class="lb">季節</span>${toggles('seasons', SEASONS, coord.season ? [coord.season] : [])}</div>
    <button class="btn pri" id="oSave" style="width:100%">保存</button>`);
  $('#oSave').onclick = async () => {
    const o = { id: uid(), name: $('#oName').value.trim() || `コーデ ${outfits.length + 1}`, seasons: groupVals('seasons'), items: { ...coord.sel }, created: Date.now(), worn: [] };
    await put('outfits', o); outfits.push(o); closeSheet(); toast('保存しました'); render();
  };
}

// ---------- 保存済みコーデ ----------
const stack = o => { const vp = viewOf(o.items); return CATS.map(c => figHTML(c.id, o.items, vp)).join(''); };
function renderOutfits() {
  if (!outfits.length) { $('#olist').innerHTML = `<div class="empty" style="grid-column:1/-1"><b>保存したコーデはまだありません</b>コーデ画面で組み合わせを作って「保存」を押してください。</div>`; return; }
  $('#olist').innerHTML = [...outfits].sort((a, b) => b.created - a.created).map(o => `
    <button class="card" data-oid="${esc(o.id)}">
      <div class="ostack">${stack(o) || '<span class="note">服が削除されています</span>'}</div>
      <div class="nm">${esc(o.name)}</div>
      <div class="sm">${o.worn?.length ? `${o.worn.length}回着た · 最後 ${esc(o.worn.at(-1).slice(5).replace('-', '/'))}` : 'まだ着ていない'}</div>
    </button>`).join('');
}
function openOutfit(id) {
  const o = outfits.find(x => x.id === id); if (!o) return;
  openSheet(`${head(esc(o.name))}
    <div class="ostack" style="max-width:300px;margin:0 auto 14px">${stack(o)}</div>
    <div class="field"><label for="oName">名前</label><input type="text" id="oName" value="${esc(o.name)}"></div>
    <div class="btns field"><button class="btn pri" id="oOpen">コーデ画面で開く</button><button class="btn" id="oRename">名前を保存</button></div>
    <div class="btns"><button class="btn warn" id="oDel">削除</button></div>`);
  $('#oOpen').onclick = () => { coord.sel = Object.fromEntries(CATS.map(c => [c.id, byId(o.items[c.id]) ? o.items[c.id] : ''])); coord.season = ''; pref.set('sel', coord.sel); closeSheet(); show('coord'); };
  $('#oRename').onclick = async () => { o.name = $('#oName').value.trim() || o.name; await put('outfits', o); closeSheet(); render(); toast('保存しました'); };
  $('#oDel').onclick = async e => { if (!armed(e.currentTarget, 'もう一度押すと削除')) return; await del('outfits', o.id); outfits = outfits.filter(x => x !== o); closeSheet(); render(); toast('削除しました'); };
}

// ---------- 設定 ----------
async function renderSettings() {
  $('#sBg').checked = pref.get('bg', true);
  $('#markerCm').value = markerCm();
  try {
    const e = await navigator.storage.estimate();
    const p = await navigator.storage.persisted?.();
    $('#usage').textContent = `使用中 ${(e.usage / 1048576).toFixed(1)}MB（服 ${items.length}着・コーデ ${outfits.length}件）${p ? ' · 消されにくい設定済み' : ''}`;
  } catch { $('#usage').textContent = `服 ${items.length}着・コーデ ${outfits.length}件`; }
}
const BLOB_KEYS = ['img', 'thumb', 'orig', 'cut'];
const blobToData = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
const dataToBlob = d => fetch(d).then(r => r.blob());
async function exportAll() {
  toast('書き出し中…');
  const its = [];
  for (const i of items) { const o = { ...i }; for (const k of BLOB_KEYS) if (o[k]) o[k] = await blobToData(o[k]); its.push(o); }
  const blob = new Blob([JSON.stringify({ app: 'temochi', v: 1, exported: new Date().toISOString(), items: its, outfits })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `temochi-${today()}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function importAll(file) {
  try {
    const j = JSON.parse(await file.text());
    if (j.app !== 'temochi') throw new Error('てもちの書き出しファイルではありません');
    let n = 0;
    for (const i of j.items || []) {
      const it = { ...i }; for (const k of BLOB_KEYS) if (it[k]) it[k] = await dataToBlob(it[k]);
      dropUrls(it.id); await put('items', it); n++;
    }
    for (const o of j.outfits || []) await put('outfits', o);
    await load(); render(); toast(`${n}着を読み込みました`);
  } catch (e) { console.error(e); toast('読み込めませんでした：' + e.message); }
}

// ---------- イベント ----------
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
$('#fab').onclick = openAdd;
$('#catChips').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (b) { f.cat = b.dataset.cat; renderCloset(); } });
for (const [id, k] of [['fColor', 'color'], ['fSeason', 'season'], ['fSort', 'sort']]) $('#' + id).addEventListener('change', e => { f[k] = e.target.value; renderCloset(); });
$('#grid').addEventListener('click', e => { const c = e.target.closest('[data-id]'); if (c) openEdit(c.dataset.id); });
$('#olist').addEventListener('click', e => { const c = e.target.closest('[data-oid]'); if (c) openOutfit(c.dataset.oid); });
$('#coordSeason').addEventListener('click', e => { const b = e.target.closest('[data-season]'); if (b) { coord.season = b.dataset.season; renderCoord(); } });
$('#lanectl').addEventListener('click', e => {
  const l = e.target.closest('[data-lock]');
  if (l) { const c = l.dataset.lock; coord.lock[c] = !coord.lock[c]; l.setAttribute('aria-pressed', String(coord.lock[c])); toast(coord.lock[c] ? `${catName(c)}を固定しました（シャッフルで変わりません）` : `${catName(c)}の固定を外しました`); return; }
  const s = e.target.closest('[data-step]');
  if (s) stepCat(s.closest('.lc').dataset.cat, Number(s.dataset.step));
});
// 舞台の上で左右にスワイプして入れ替える
{
  const st = $('#stage'); let drag = null;
  const figOf = cat => $(`.fig[data-cat="${cat}"]:not(.leaving)`, st);
  st.addEventListener('pointerdown', e => { if (!items.length || drag) return; const cat = zoneAt(e); if (cat) drag = { cat, id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, h: null }; });
  st.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.h === null && Math.hypot(dx, dy) > 8) { drag.h = Math.abs(dx) > Math.abs(dy); if (drag.h) st.setPointerCapture(e.pointerId); }
    if (drag.h) { drag.dx = dx; const el = figOf(drag.cat); if (el) { el.style.transition = 'none'; el.style.translate = `${dx}px 0`; } }
  });
  const up = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.h) return;
    if (Math.abs(d.dx) > 45) stepCat(d.cat, d.dx < 0 ? 1 : -1);
    else { const el = figOf(d.cat); if (el) { el.style.transition = 'translate .2s'; el.style.translate = '0 0'; } }
  };
  st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
}
$('#ov').oninput = e => { look.ov = Number(e.target.value); pref.set('ov', look.ov); drawStage(); };
$('#tuck').onclick = e => { look.tuck = !look.tuck; pref.set('tuck', look.tuck); e.currentTarget.setAttribute('aria-pressed', String(look.tuck)); drawStage(); };
$('#shuffle').onclick = shuffle;
$('#saveOutfit').onclick = openSaveOutfit;
$('#wearCoord').onclick = wearCoord;
$('#sBg').onchange = e => pref.set('bg', e.target.checked);
$('#preload').onclick = async e => {
  const btn = e.currentTarget, bar = $('#preProg'); btn.disabled = true; bar.hidden = false;
  try {
    const m = await loadBgLib();
    await m.preload({ ...BG_CFG, progress: (k, cur, tot) => { if (tot) $('i', bar).style.width = (cur / tot * 100) + '%'; } });
    $('i', bar).style.width = '100%'; toast('AIモデルを取得しました。オフラインでも背景を消せます');
  } catch (err) { console.error(err); toast('取得できませんでした。通信状態を確認してください'); }
  btn.disabled = false;
};
$('#persist').onclick = async () => {
  const ok = await navigator.storage?.persist?.().catch(() => false);
  toast(ok ? '消されにくい設定にしました' : 'このブラウザーでは設定できませんでした。書き出しでバックアップしてください');
  renderSettings();
};
$('#export').onclick = exportAll;
$('#markerCm').onchange = e => { const v = Number(e.target.value); if (v > 0) { pref.set('markerCm', v); toast(`マーカーの大きさを ${v}cm にしました`); } };
$('#remeasureAll').onclick = async e => {
  const b = e.currentTarget, list = items.filter(i => i.orig && i.cut);
  if (!list.length) return toast('測り直せる服がありません');
  b.disabled = true; let ok = 0;
  for (let n = 0; n < list.length; n++) {
    b.textContent = `測り直しています… ${n + 1}/${list.length}`;
    try { const v = await remeasure(list[n]); Object.assign(list[n], v); dropUrls(list[n].id); await put('items', list[n]); ok++; } catch (err) { console.warn(err); }
  }
  b.disabled = false; b.textContent = 'マーカーが写っている服をすべて測り直す';
  render(); toast(`${ok}着を測り直しました（マーカーが見つからなかった服はそのままです）`);
};
$('#import').onchange = e => { const fl = e.target.files[0]; if (fl) importAll(fl); e.target.value = ''; };
$('#wipe').onclick = async e => {
  if (!armed(e.currentTarget, 'もう一度押すとすべて削除')) return;
  await clear('items'); await clear('outfits');
  for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear();
  items = []; outfits = []; coord.sel = {}; pref.set('sel', {});
  render(); toast('すべて削除しました');
};
document.addEventListener('keydown', e => {
  if (view !== 'coord' || sheet.open || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const lc = document.activeElement?.closest?.('.lc') || $('.lc[data-cat="tops"]') || $('.lc'); if (!lc) return;
  $(`[data-step="${e.key === 'ArrowLeft' ? -1 : 1}"]`, lc).click();
});

// ---------- 起動 ----------
async function load() { [items, outfits] = await Promise.all([getAll('items'), getAll('outfits')]); migrate(); }
// 以前の版で登録した服に、服本体の範囲と中心の情報を足す
async function migrate() {
  const old = items.filter(i => i.m?.v !== 5);
  for (const it of old) {
    try {
      // v4は画像はそのままで、測り直すだけ
      if (it.m?.v === 4) { it.m = measure(toCanvas(await loadImg(it.img), 900)); await put('items', it); continue; }
      // 横向き・逆さまのズボンは縦に直す
      if (it.cat === 'bottoms') {
        const deg = bottomsTurn(toCanvas(await loadImg(it.cut || it.img), 900));
        if (deg) Object.assign(it, await rotateItem(it, deg));
      }
      const c = toCanvas(await loadImg(it.img), 900);
      cleanAlpha(c);
      const fin = await finalize(c, it.real ? it.real.w / c.width : 0);
      Object.assign(it, { img: fin.img, thumb: fin.thumb, m: fin.m, real: fin.real });
      if (fin.real) it.mlen = mainLen(fin.m, fin.real, it.cat);
      dropUrls(it.id); await put('items', it);
    } catch (e) { console.warn(e); }
  }
  if (old.length) render();
}
fillFilters();
load().then(() => show('closet')).catch(e => { console.error(e); toast('データを読み込めませんでした'); show('closet'); });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(console.warn);
}
