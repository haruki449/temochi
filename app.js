// てもち — 手持ちの服を見て、組み合わせを試すPWA
// データはすべて端末内（IndexedDB）に保存する
{
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const CATS = [
  { id: 'outer', name: 'アウター', h: 120 },
  { id: 'tops', name: 'トップス', h: 130 },
  { id: 'bottoms', name: 'ボトムス', h: 140 },
  { id: 'shoes', name: '靴', h: 76 },
  { id: 'acc', name: '小物', h: 70 },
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

async function processFile(file, useBg, onProg) {
  const im = await loadImg(file);
  let c = toCanvas(im, 1280);
  let bgDone = false;
  if (useBg) {
    try {
      const out = await removeBg(await toBlob(c, 'image/jpeg', 0.92), onProg);
      c = trim(toCanvas(await loadImg(out), 1280));
      bgDone = true;
    } catch (e) {
      console.warn(e);
      toast('背景を消せなかったので、元の写真で登録します');
    }
  }
  const big = toCanvas(c, 900), small = toCanvas(c, 320);
  return { img: await toBlob(big), thumb: await toBlob(small), colors: detectColors(small), bg: bgDone };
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
      });
      const it = { id: uid(), name: '', cat, seasons, colors: r.colors, memo: '', created: Date.now() + n, worn: [], img: r.img, thumb: r.thumb };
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

// 服の編集
function openEdit(id) {
  const it = byId(id); if (!it) return;
  openSheet(`${head('服の詳細')}
    <div class="big"><img src="${imgUrl(it, true)}" alt=""></div>
    <div class="field"><label for="eName">名前</label><input type="text" id="eName" value="${esc(it.name)}" placeholder="${esc(catName(it.cat))}"></div>
    <div class="field"><span class="lb">種類</span>${radio('cat', it.cat)}</div>
    <div class="field"><span class="lb">色（自動判定。違えば直してください）</span>${colorToggles(it.colors || [])}</div>
    <div class="field"><span class="lb">季節（選ばなければ通年）</span>${toggles('seasons', SEASONS, it.seasons || [])}</div>
    <div class="field"><label for="eMemo">メモ</label><textarea id="eMemo" placeholder="買った店、サイズなど">${esc(it.memo)}</textarea></div>
    <p class="note field">着た回数 ${it.worn?.length || 0}回 · ${lastWornText(it)}</p>
    <div class="btns field"><button class="btn pri" id="eSave">保存</button><button class="btn" id="eWear">今日着た</button></div>
    <div class="btns"><button class="btn" id="eCoord">これでコーデを組む</button><button class="btn warn" id="eDel">削除</button></div>`);
  const collect = () => ({ ...it, name: $('#eName').value.trim(), cat: groupVals('cat')[0] || it.cat, colors: groupVals('colors'), seasons: groupVals('seasons'), memo: $('#eMemo').value });
  const save = async v => { await put('items', v); Object.assign(it, v); render(); };
  $('#eSave').onclick = async () => { await save(collect()); closeSheet(); toast('保存しました'); };
  $('#eWear').onclick = async () => { const v = collect(); if (v.worn.at(-1) !== today()) v.worn = [...v.worn, today()]; await save(v); closeSheet(); toast('今日着た服として記録しました'); };
  $('#eCoord').onclick = async () => { await save(collect()); coord.sel[it.cat] = it.id; closeSheet(); show('coord'); };
  $('#eDel').onclick = async e => {
    if (!armed(e.currentTarget, 'もう一度押すと削除')) return;
    await del('items', it.id); items = items.filter(x => x !== it); dropUrls(it.id);
    for (const c of CATS) if (coord.sel[c.id] === it.id) delete coord.sel[c.id];
    closeSheet(); render(); toast('削除しました');
  };
}

// ---------- コーデ ----------
const coord = { sel: pref.get('sel', {}), lock: {}, season: '' };
const inSeason = i => !coord.season || !i.seasons?.length || i.seasons.includes(coord.season);
function renderCoord() {
  $('#coordSeason').innerHTML = ['', ...SEASONS].map(s => `<button class="chip" data-season="${s}" aria-pressed="${coord.season === s}">${s || '通年'}</button>`).join('');
  if (!items.length) {
    $('#rows').innerHTML = `<div class="empty"><b>服を登録すると組み合わせを試せます</b>クローゼットの＋から追加してください。</div>`;
    $('#palette').innerHTML = ''; return;
  }
  $('#rows').innerHTML = CATS.map(c => {
    const list = items.filter(i => i.cat === c.id && inSeason(i)).sort((a, b) => b.created - a.created);
    if (!list.length) return '';
    return `<div class="row" data-cat="${c.id}">
      <div class="rowhead">${c.name}
        <button class="mini" data-step="-1" aria-label="${c.name}の前の服">‹</button><button class="mini" data-step="1" aria-label="${c.name}の次の服">›</button>
        <button class="mini lk" data-lock="${c.id}" aria-pressed="${!!coord.lock[c.id]}">${coord.lock[c.id] ? '固定中' : '固定'}</button></div>
      <div class="sc" style="--h:${c.h}px">
        <div class="sl" data-id=""><span class="none">なし</span></div>
        ${list.map(i => `<div class="sl" data-id="${esc(i.id)}"><img src="${imgUrl(i)}" alt="${esc(i.name || c.name)}"></div>`).join('')}
      </div></div>`;
  }).join('');
  for (const row of $$('.row')) {
    const sc = $('.sc', row);
    scrollToSel(row, false);
    let t; sc.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(() => pickFromScroll(row), 90); }, { passive: true });
  }
  renderPalette();
}
function slideOf(row) { const sc = $('.sc', row), id = coord.sel[row.dataset.cat] || ''; return $$('.sl', sc).find(s => s.dataset.id === id) || $('.sl', sc); }
function scrollToSel(row, smooth) {
  const sc = $('.sc', row), s = slideOf(row);
  mark(row, s);
  sc.scrollTo({ left: s.offsetLeft - (sc.clientWidth - s.clientWidth) / 2, behavior: smooth ? 'smooth' : 'instant' });
}
const mark = (row, s) => { for (const x of $$('.sl', row)) x.classList.toggle('on', x === s); };
function pickFromScroll(row) {
  const sc = $('.sc', row), mid = sc.scrollLeft + sc.clientWidth / 2;
  let best, bd = Infinity;
  for (const s of $$('.sl', sc)) { const d = Math.abs(s.offsetLeft + s.clientWidth / 2 - mid); if (d < bd) { bd = d; best = s; } }
  if (!best) return;
  mark(row, best);
  const cat = row.dataset.cat;
  if (best.dataset.id) coord.sel[cat] = best.dataset.id; else delete coord.sel[cat];
  pref.set('sel', coord.sel);
  renderPalette();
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
    if (optional && Math.random() < 0.4) delete coord.sel[c.id];
    else coord.sel[c.id] = list[Math.floor(Math.random() * list.length)].id;
  }
  pref.set('sel', coord.sel);
  for (const row of $$('.row')) scrollToSel(row, true);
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
const stack = o => CATS.map(c => byId(o.items[c.id])).filter(Boolean).map(i => `<img src="${imgUrl(i)}" alt="">`).join('');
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
    <div class="ostack" style="aspect-ratio:auto;height:340px;margin-bottom:14px">${stack(o)}</div>
    <div class="field"><label for="oName">名前</label><input type="text" id="oName" value="${esc(o.name)}"></div>
    <div class="btns field"><button class="btn pri" id="oOpen">コーデ画面で開く</button><button class="btn" id="oRename">名前を保存</button></div>
    <div class="btns"><button class="btn warn" id="oDel">削除</button></div>`);
  $('#oOpen').onclick = () => { coord.sel = { ...o.items }; for (const k in coord.sel) if (!byId(coord.sel[k])) delete coord.sel[k]; coord.season = ''; pref.set('sel', coord.sel); closeSheet(); show('coord'); };
  $('#oRename').onclick = async () => { o.name = $('#oName').value.trim() || o.name; await put('outfits', o); closeSheet(); render(); toast('保存しました'); };
  $('#oDel').onclick = async e => { if (!armed(e.currentTarget, 'もう一度押すと削除')) return; await del('outfits', o.id); outfits = outfits.filter(x => x !== o); closeSheet(); render(); toast('削除しました'); };
}

// ---------- 設定 ----------
async function renderSettings() {
  $('#sBg').checked = pref.get('bg', true);
  try {
    const e = await navigator.storage.estimate();
    const p = await navigator.storage.persisted?.();
    $('#usage').textContent = `使用中 ${(e.usage / 1048576).toFixed(1)}MB（服 ${items.length}着・コーデ ${outfits.length}件）${p ? ' · 消されにくい設定済み' : ''}`;
  } catch { $('#usage').textContent = `服 ${items.length}着・コーデ ${outfits.length}件`; }
}
const blobToData = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
const dataToBlob = d => fetch(d).then(r => r.blob());
async function exportAll() {
  toast('書き出し中…');
  const its = [];
  for (const i of items) its.push({ ...i, img: await blobToData(i.img), thumb: await blobToData(i.thumb) });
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
      const it = { ...i, img: await dataToBlob(i.img), thumb: await dataToBlob(i.thumb) };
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
$('#rows').addEventListener('click', e => {
  const l = e.target.closest('[data-lock]');
  if (l) { const c = l.dataset.lock; coord.lock[c] = !coord.lock[c]; l.setAttribute('aria-pressed', String(coord.lock[c])); l.textContent = coord.lock[c] ? '固定中' : '固定'; return; }
  const s = e.target.closest('[data-step]');
  if (s) {
    const row = s.closest('.row'), sl = $$('.sl', row), i = sl.indexOf(slideOf(row));
    const nx = sl[(i + Number(s.dataset.step) + sl.length) % sl.length];
    if (nx.dataset.id) coord.sel[row.dataset.cat] = nx.dataset.id; else delete coord.sel[row.dataset.cat];
    pref.set('sel', coord.sel); scrollToSel(row, true); renderPalette();
  }
});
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
  const row = document.activeElement?.closest?.('.row') || $('.row'); if (!row) return;
  $(`[data-step="${e.key === 'ArrowLeft' ? -1 : 1}"]`, row).click();
});

// ---------- 起動 ----------
async function load() { [items, outfits] = await Promise.all([getAll('items'), getAll('outfits')]); }
fillFilters();
load().then(() => show('closet')).catch(e => { console.error(e); toast('データを読み込めませんでした'); show('closet'); });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(console.warn);
}
