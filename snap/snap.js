// Snap → See 3 picks → Swatches → Buy.
// 1. The customer snaps their window (or uses our sample room).
// 2. We find the window corners (DETECT_URL Worker, or they drag the dots) and straighten the photo into a room plate.
// 3. In parallel: the Worker restyles the room (RESTYLE_URL) and Dana (the AI, PICKS_URL) picks 3 shades from our catalog.
// 4. We draw each pick on their room. They swipe, pick one, then get swatches of all 3 (testing stub for now) or buy.
// With no Worker deployed, everything still works: manual dots, their photo as is, and the fallback picks.
import { DETECT_URL as CFG_DETECT, WORKER_URL, DANA_SMS, smsHref } from '../flow/config.js';
import { buildPlate, warpToPlate, plateCoverage, PLATE_W, PLATE_H } from '../flow/room-plate.js';
import { saveMyRoom } from '../flow/my-room.js';
import { optionById, normalizePicks, fallbackPicks, TYPE_LABEL, LIGHT_LABEL } from '../flow/pick-options.js';
import { loadTile, composeRoom } from '../flow/shade-draw.js';
import { money, ESTIMATE_NOTE } from '../flow/pricing.js';

// /snap/ uses the Worker even while Try on your window doesn't (DETECT_URL there stays '').
const BASE = (CFG_DETECT || WORKER_URL || '').replace(/\/+$/, '');
// Room cleanup is a minimal "tidy" of the customer's real photo (/tidy): the old shade and loose clutter go, nothing else
// changes, and sameRoom() below throws the AI version out if the walls or furniture changed anyway. ?tidy=0 turns it off.
// The old full "restyle" (new paint, new furniture) is no longer used here.
const TIDY = new URLSearchParams(location.search).get('tidy') !== '0';
const DETECT_URL = BASE, RESTYLE_URL = '', TIDY_URL = BASE && TIDY ? BASE + '/tidy' : '', PICKS_URL = BASE ? BASE + '/picks' : '';
const TIDY_TIMEOUT_MS = 90000;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const slug = s => s.toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const track = (ev, props) => { try { window.posthog && window.posthog.capture(ev, props); } catch {} };

const DEFAULT_CORNERS = [[0.26, 0.2], [0.74, 0.2], [0.74, 0.7], [0.26, 0.7]];
const SAMPLE = { src: '../try-your-window/sample-window.webp', corners: [[208 / 950, 128 / 633], [740 / 950, 128 / 633], [740 / 950, 491 / 633], [208 / 950, 491 / 633]] };
const DETECT_PX = 768, DETECT_TIMEOUT_MS = 5000, PICKS_TIMEOUT_MS = 25000, RESTYLE_TIMEOUT_MS = 100000;
const SLOTS = ['Pick 1 · Best fit', 'Pick 2 · Different light', 'Pick 3 · Wildcard'];
const THUMB_LABEL = ['Best fit', 'Different light', 'Wildcard'];
const DROP = 0.68;

const state = { photo: null, corners: null, sample: false, room: null, picks: [], room_type: '', idx: 0, views: [] };
const screens = ['start', 'corners', 'working', 'results'];
function show(id) {
  for (const s of screens) $(s).hidden = s !== id;
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

/* ---------------- 1. Photo in ---------------- */
function toCanvas(img, max = 1600) {
  const sc = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round((img.naturalWidth || img.width) * sc));
  cv.height = Math.max(1, Math.round((img.naturalHeight || img.height) * sc));
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return cv;
}
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
const toBlob = (cv, q = 0.86) => new Promise(res => cv.toBlob(res, 'image/jpeg', q));
function scaled(cv, maxSide) {
  const sc = Math.min(1, maxSide / Math.max(cv.width, cv.height)), out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(cv.width * sc)); out.height = Math.max(1, Math.round(cv.height * sc));
  out.getContext('2d').drawImage(cv, 0, 0, out.width, out.height);
  return out;
}

async function readFile(input) {
  const f = input.files && input.files[0]; input.value = '';
  if (!f) return;
  $('err').hidden = true;
  const url = URL.createObjectURL(f);
  try {
    const img = await loadImg(url);
    state.photo = toCanvas(img); state.sample = false;
    track('snap_photo', { source: input.id });
    startCorners(DEFAULT_CORNERS, true);
  } catch {
    $('err').textContent = "We couldn't open that photo. Try a JPG or PNG, or take a new one."; $('err').hidden = false; show('start');
  } finally { URL.revokeObjectURL(url); }
}
$('cam').addEventListener('change', e => readFile(e.target));
$('lib').addEventListener('change', e => readFile(e.target));
$('sample').addEventListener('click', async () => {
  const img = await loadImg(SAMPLE.src);
  state.photo = toCanvas(img); state.sample = true; state.corners = SAMPLE.corners.map(p => p.slice());
  track('snap_photo', { source: 'sample' });
  makeRoom();
});

/* ---------------- 2. Corners ---------------- */
const cStage = $('cStage'), cCanvas = $('cCanvas'), outline = $('outline'), handles = [...cStage.querySelectorAll('.handle')];
let detectJob = null;
function startCorners(corners, detect) {
  state.corners = corners.map(p => p.slice());
  cCanvas.width = state.photo.width; cCanvas.height = state.photo.height;
  cCanvas.getContext('2d').drawImage(state.photo, 0, 0);
  show('corners');
  requestAnimationFrame(placeHandles);
  $('hint').textContent = 'Drag the 4 dots to the inside corners of your window.';
  if (detect && DETECT_URL) detectWindow();
}
function placeHandles() {
  const w = cStage.clientWidth, h = cStage.clientHeight;
  handles.forEach((el, i) => { const [x, y] = state.corners[i]; el.style.left = x * w + 'px'; el.style.top = y * h + 'px'; });
  outline.querySelector('polygon').setAttribute('points', state.corners.map(([x, y]) => `${x * w},${y * h}`).join(' '));
}
new ResizeObserver(() => { if (!$('corners').hidden) placeHandles(); }).observe(cStage);
handles.forEach((el, i) => {
  let off = null;
  el.addEventListener('pointerdown', e => {
    e.preventDefault(); el.setPointerCapture(e.pointerId); cancelDetect();
    const r = cStage.getBoundingClientRect(), [x, y] = state.corners[i];
    off = [x * r.width - (e.clientX - r.left), y * r.height - (e.clientY - r.top)];
  });
  el.addEventListener('pointermove', e => {
    if (!off) return;
    const r = cStage.getBoundingClientRect();
    state.corners[i] = [clamp((e.clientX - r.left + off[0]) / r.width, 0, 1), clamp((e.clientY - r.top + off[1]) / r.height, 0, 1)];
    placeHandles();
  });
  const end = () => { off = null; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', e => {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!k) return; e.preventDefault(); cancelDetect();
    const s = e.shiftKey ? 0.02 : 0.005, [x, y] = state.corners[i];
    state.corners[i] = [clamp(x + k[0] * s, 0, 1), clamp(y + k[1] * s, 0, 1)];
    placeHandles();
  });
});
const validQuad = q => Array.isArray(q) && q.length === 4 &&
  q.every(p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && v >= 0 && v <= 1));
function cancelDetect() {
  if (!detectJob) return;
  detectJob.ctrl.abort(); clearTimeout(detectJob.timer); detectJob = null; $('finding').hidden = true;
}
async function detectWindow() {
  const ctrl = new AbortController(), job = { ctrl, timer: setTimeout(() => ctrl.abort(), DETECT_TIMEOUT_MS) };
  detectJob = job; $('finding').hidden = false;
  let windows = [];
  try {
    const r = await fetch(DETECT_URL, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: await toBlob(scaled(state.photo, DETECT_PX), 0.8), signal: ctrl.signal });
    if (!r.ok) throw new Error('detect ' + r.status);
    const j = await r.json();
    windows = (Array.isArray(j.windows) ? j.windows : []).filter(w => w && validQuad(w.corners));
  } catch { windows = []; }
  if (detectJob !== job) return;
  clearTimeout(job.timer); detectJob = null; $('finding').hidden = true;
  if (!windows.length) { $('hint').textContent = "We couldn't spot the window. Drag the 4 dots to its inside corners."; return; }
  state.corners = windows[0].corners.map(p => p.slice());
  $('hint').textContent = "Found it. Nudge the dots if they're off.";
  placeHandles();
}
$('looksRight').addEventListener('click', () => { cancelDetect(); makeRoom(); });

/* ---------------- 3. Room + picks ---------------- */
// What the customer sees: their own photo (not the straightened plate, whose edges smear), cropped around the
// window, with the window as the bounding box of the corners. room.plate keeps the straightened version for 3D.
function photoView(photo, corners) {
  const W = photo.width, H = photo.height;
  const q = corners.map(([x, y]) => [x * W, y * H]);
  const bx0 = Math.min(...q.map(p => p[0])), bx1 = Math.max(...q.map(p => p[0]));
  const by0 = Math.min(...q.map(p => p[1])), by1 = Math.max(...q.map(p => p[1]));
  const ww = bx1 - bx0, wh = by1 - by0;
  // 4:3 crop about twice the window's width, window slightly above center; shrink to fit the photo if needed.
  let cw = Math.max(ww * 1.9, wh * 2.2 * 4 / 3), ch = cw * 3 / 4;
  const s = Math.min(1, W / cw, H / ch); cw *= s; ch *= s;
  let cx = (bx0 + bx1) / 2 - cw / 2, cy = (by0 + by1) / 2 - ch * 0.45;
  cx = clamp(cx, 0, W - cw); cy = clamp(cy, 0, H - ch);
  const out = document.createElement('canvas');
  const sc = Math.min(1, 1600 / cw);
  out.width = Math.round(cw * sc); out.height = Math.round(ch * sc);
  out.getContext('2d').drawImage(photo, cx, cy, cw, ch, 0, 0, out.width, out.height);
  return { canvas: out, win: [(bx0 - cx) * sc, (by0 - cy) * sc, (bx1 - cx) * sc, (by1 - cy) * sc] };
}

function step(k, status) {
  const li = $('progress').querySelector(`[data-k="${k}"]`);
  li.classList.toggle('on', status === 'on'); li.classList.toggle('ok', status === 'ok');
}
function paintWorking(cv) {
  const w = $('wCanvas'); w.width = cv.width; w.height = cv.height; w.getContext('2d').drawImage(cv, 0, 0);
}
const iou = (a, b) => {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - ix * iy;
  return u > 0 ? ix * iy / u : 0;
};
const bbox = q => [Math.min(...q.map(p => p[0])), Math.min(...q.map(p => p[1])), Math.max(...q.map(p => p[0])), Math.max(...q.map(p => p[1]))];

// Tidy the centered room plate: the AI removes the old shade and clutter and repaints the stretched edges. Falls back
// to the untouched plate on any failure, or if the AI changed the room (sameRoom, real-photo areas only).
async function tidyPlate(base) {
  if (!TIDY_URL) return base;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), TIDY_TIMEOUT_MS);
  try {
    let body = await toBlob(base.canvas, 0.85);
    if (body.size > 1400 * 1024) body = await toBlob(base.canvas, 0.7);
    const r = await fetch(TIDY_URL, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body, signal: ctrl.signal });
    if (!r.ok) throw new Error('tidy ' + r.status);
    const j = await r.json(), img = await loadImg(j.image);
    const out = document.createElement('canvas'); out.width = PLATE_W; out.height = PLATE_H;
    out.getContext('2d').drawImage(img, 0, 0, PLATE_W, PLATE_H);
    // The window should not have moved; use the AI's corners only if they agree with ours.
    let win = base.win, score = 0.6;
    for (const w of (Array.isArray(j.windows) ? j.windows : [])) {
      if (!validQuad(w.corners)) continue;
      const b = bbox(w.corners.map(([x, y]) => [x * PLATE_W, y * PLATE_H])).map(Math.round);
      const sc = iou(b, base.win);
      if (sc > score) { score = sc; win = b; }
    }
    const check = sameRoom(base.canvas, out, base.win, plateCoverage(state.photo, state.corners, base.win, 48, 32));
    console.info('[snap] tidy check', JSON.stringify(check));
    if (!check.ok) return { ...base, tidyRejected: check };
    return { canvas: out, win, floor: j.floor, tidy: true };
  } catch (e) {
    console.info('[snap] tidy skipped', String(e && e.message || e));
    return base;
  } finally { clearTimeout(timer); }
}
// Did the AI keep the room? Compare both images on a coarse grid, outside the window area (where the old shade and
// the view live). Clutter removal changes a few cells; a repaint or swapped furniture changes many.
function sameRoom(a, b, win, coverage) {
  const GW = 48, GH = 32;
  const grid = src => { const c = document.createElement('canvas'); c.width = GW; c.height = GH; const x = c.getContext('2d'); x.drawImage(src, 0, 0, GW, GH); return x.getImageData(0, 0, GW, GH).data; };
  const A = grid(a), B = grid(b), W = a.width, H = a.height;
  const [x0, y0, x1, y1] = win, padX = (x1 - x0) * 0.12, padTop = (y1 - y0) * 0.9, padBot = (y1 - y0) * 0.1;
  const tone = [], hue = [];
  for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
    const px = (gx + 0.5) / GW * W, py = (gy + 0.5) / GH * H;
    if (px > x0 - padX && px < x1 + padX && py > y0 - padTop && py < y1 + padBot) continue; // window + old shade area
    if (coverage && !coverage[gy * GW + gx]) continue; // smeared edge: the AI is supposed to repaint it
    const i = (gy * GW + gx) * 4;
    const la = A[i] + A[i + 1] + A[i + 2] + 1, lb = B[i] + B[i + 1] + B[i + 2] + 1;
    tone.push(Math.abs(la - lb) / 3);
    // Color with brightness divided out: exposure tweaks barely move it, a new paint color moves it a lot.
    hue.push((Math.abs(A[i] / la - B[i] / lb) + Math.abs(A[i + 1] / la - B[i + 1] / lb) + Math.abs(A[i + 2] / la - B[i + 2] / lb)) * 255);
  }
  if (tone.length < 50) return { ok: true, cells: tone.length };
  const q = (arr, f) => [...arr].sort((m, n) => m - n)[Math.floor(arr.length * f)];
  const r = { tone: Math.round(q(tone, 0.5)), toneP80: Math.round(q(tone, 0.8)), hue: Math.round(q(hue, 0.5)), hueP80: Math.round(q(hue, 0.8)), cells: tone.length };
  r.ok = r.tone < 24 && r.toneP80 < 45 && r.hue < 14 && r.hueP80 < 28;
  return r;
}

// Restyle the straightened room; image models move the window a little, so square it up again. Falls back to `base`.
async function restyleRoom(base) {
  if (!RESTYLE_URL) return base;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), RESTYLE_TIMEOUT_MS);
  try {
    const r = await fetch(RESTYLE_URL, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: await toBlob(base.canvas, 0.86), signal: ctrl.signal });
    if (!r.ok) throw new Error('restyle ' + r.status);
    const j = await r.json(), img = await loadImg(j.image);
    const sx = PLATE_W / img.naturalWidth, sy = PLATE_H / img.naturalHeight;
    let best = null, score = 0.3;
    for (const w of (Array.isArray(j.windows) ? j.windows : [])) {
      if (!validQuad(w.corners)) continue;
      const q = w.corners.map(([x, y]) => [x * img.naturalWidth, y * img.naturalHeight]);
      const s = iou(bbox(q).map((v, i) => v * (i % 2 ? sy : sx)), base.win);
      if (s > score) { score = s; best = q; }
    }
    if (!best) {
      const cv = document.createElement('canvas'); cv.width = PLATE_W; cv.height = PLATE_H;
      cv.getContext('2d').drawImage(img, 0, 0, PLATE_W, PLATE_H);
      return { canvas: cv, win: base.win, floor: j.floor };
    }
    const rect = bbox(best).map((v, i) => Math.round(v * (i % 2 ? sy : sx)));
    return { canvas: warpToPlate(img, best, rect), win: rect, floor: j.floor };
  } catch { return base; } finally { clearTimeout(timer); }
}

// Dana's 3 picks for this room (always 3 real options; fallback picks when there's no Worker or it fails).
async function getPicks(base) {
  if (!PICKS_URL) return fallbackPicks();
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), PICKS_TIMEOUT_MS);
  try {
    const r = await fetch(PICKS_URL, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: await toBlob(scaled(base.canvas, DETECT_PX), 0.8), signal: ctrl.signal });
    if (!r.ok) throw new Error('picks ' + r.status);
    return normalizePicks(await r.json());
  } catch { return fallbackPicks(); } finally { clearTimeout(timer); }
}

let busy = false;
// Keep the customer's room as photographed. Only rectify its perspective.
$('direct3D').addEventListener('click', async () => {
  if (busy) return;
  cancelDetect();
  const q = state.corners;
  const convex = validQuad(q) && q.every(([x,y],i) => {
    const [a,b] = q[(i+1)%4], [c,d] = q[(i+2)%4];
    return (a-x)*(d-y)-(b-y)*(c-x) > .001;
  });
  if (!convex) {
    $('hint').textContent = 'Move the four dots to separate corners, starting at the top left.';
    return;
  }
  busy = true;
  $('direct3D').disabled = $('looksRight').disabled = true;
  $('hint').textContent = 'Fitting the shade to your window…';
  try {
    const room = buildPlate(state.photo, q);
    if (!await saveRoomForStudio(room)) throw new Error('Room storage unavailable');
    sessionStorage.removeItem('tl-dana-picks');
    sessionStorage.removeItem('tl-dana-note');
    location.href = studioHref({type:'roman',family:'Raw Linen',color:'Flax'});
  } catch {
    $('hint').textContent = 'Could not open 3D. Check browser storage or try another photo.';
  } finally {
    busy = false;
    $('direct3D').disabled = $('looksRight').disabled = false;
  }
});

async function makeRoom() {
  if (busy) return; busy = true;
  show('working');
  ['room', 'picks', 'hang'].forEach(k => step(k, ''));
  try {
    await sleep(30); // let the screen paint before the warp
    const base = buildPlate(state.photo, state.corners);
    paintWorking(photoView(state.photo, state.corners).canvas);
    step('room', 'on'); step('picks', 'on');
    const t0 = Date.now();
    const roomP = tidyPlate(base).then(room => {
      step('room', 'ok'); if (room.tidy) paintWorking(room.canvas); return room;
    });
    const picksP = getPicks(base).then(p => { step('picks', 'ok'); return p; });
    const [room, picks] = await Promise.all([roomP, picksP]);
    state.room = room; state.picks = picks.picks; state.room_type = picks.room; state.note = picks.note || '';
    step('hang', 'on');
    await buildViews();
    const left = 1600 - (Date.now() - t0); if (left > 0) await sleep(left); // long enough to read what happened
    step('hang', 'ok');
    if (await openStudio(room, state.picks)) return;
    await sleep(250);
    showResults();
    track('snap_picks_shown', { fallback: !!picks.fallback, room: picks.room, picks: state.picks.map(p => p.id) });
  } catch (e) {
    console.error(e);
    show('start');
    $('err').textContent = "Something went wrong setting up your room. Try another photo, or text Dana a photo instead."; $('err').hidden = false;
  } finally { busy = false; }
}
// Hand off to the 3D studio: the room goes into this browser's storage as "Your room", Dana's picks into the session.
// Returns false (stay on the 2D results) if storage isn't available, e.g. some private browsing modes.
async function openStudio(room, picks) {
  if (!(await saveRoomForStudio(room))) return false;
  try { sessionStorage.setItem('tl-dana-picks', JSON.stringify(picks.map(p => ({ id: p.id, reason: p.reason })))); sessionStorage.setItem('tl-dana-note', state.note || ''); } catch { return false; }
  track('snap_open_studio', { tidy: !!room.tidy, picks: picks.map(p => p.id) });
  location.href = studioHref(picks[0]);
  return true;
}
async function saveRoomForStudio(room) {
  try {
    const [x0, y0, x1, y1] = room.win;
    const floor = typeof room.floor === 'number' && room.floor > 0.3 ? Math.round(room.floor * PLATE_H) : Math.round(y1 + (PLATE_H - y1) * 0.55);
    await saveMyRoom({ blob: await toBlob(room.canvas, 0.9), win: [x0, y0, x1, y1], floor: Math.max(floor, y1 + 20) });
    return true;
  } catch { return false; }
}

/* ---------------- 4. Results ---------------- */
const rCanvas = $('rCanvas');
const tileCache = new Map();
async function tileFor(p) { if (!tileCache.has(p.id)) tileCache.set(p.id, await loadTile(p)); return tileCache.get(p.id); }
async function buildViews() {
  state.views = [];
  for (const p of state.picks) {
    const tile = await tileFor(p);
    state.views.push({
      big: composeRoom(state.room.canvas, state.room.win, p, tile, 1200, DROP),
      small: composeRoom(state.room.canvas, state.room.win, p, tile, 360, DROP),
    });
  }
}
function productName(p) { return `${p.family} ${TYPE_LABEL[p.type]}`; }
function productHref(p) {
  const style = p.type === 'woven' ? 'woven' : p.type;
  return `../shades/${style}/${slug(p.family)}/?c=${encodeURIComponent(p.color)}`;
}
function studioHref(p) {
  return '../studio/?' + new URLSearchParams({ room: 'mine', s: p.type === 'woven' ? 'roman' : p.type, f: p.family, c: p.color });
}
function showResults() {
  const room = state.room_type && state.room_type !== 'other' ? `your ${state.room_type}` : 'your room';
  $('resTitle').innerHTML = `Dana's 3 picks for <em>${room}.</em>`;
  $('thumbs').replaceChildren(...state.picks.map((p, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'thumb'; b.setAttribute('aria-label', `${SLOTS[i]}: ${productName(p)} in ${p.color}`);
    const cv = state.views[i].small; cv.setAttribute('aria-hidden', 'true');
    const t = document.createElement('span'); t.textContent = THUMB_LABEL[i];
    const s = document.createElement('small'); s.textContent = `${p.family}`;
    b.append(cv, t, s);
    b.addEventListener('click', () => select(i));
    return b;
  }));
  show('results');
  select(0, true);
}
function select(i, first) {
  const n = state.picks.length;
  state.idx = ((i % n) + n) % n;
  const p = state.picks[state.idx], v = state.views[state.idx];
  rCanvas.width = v.big.width; rCanvas.height = v.big.height;
  rCanvas.getContext('2d').drawImage(v.big, 0, 0);
  rCanvas.setAttribute('aria-label', `Your room with the ${productName(p)} in ${p.color}`);
  [...$('dots').children].forEach((d, k) => d.classList.toggle('on', k === state.idx));
  [...$('thumbs').children].forEach((t, k) => t.setAttribute('aria-pressed', k === state.idx ? 'true' : 'false'));
  $('slot').textContent = SLOTS[state.idx];
  $('pickName').textContent = `${productName(p)} in ${p.color}`;
  $('pickMeta').textContent = LIGHT_LABEL[p.light] + (p.type === 'zebra' ? ' · ' + ESTIMATE_NOTE : '');
  $('pickPrice').innerHTML = `From ${money(p.price)} <small>per window</small>`;
  $('reason').querySelector('span').textContent = p.reason;
  $('buyBtn').href = productHref(p);
  $('studioLink').href = studioHref(p);
  const body = `Hi Dana! I tried Snap. I like the ${productName(p)} in ${p.color} (${SLOTS[state.idx]}). Can you help me with size and price?`;
  $('textLink').href = DANA_SMS ? smsHref(DANA_SMS, body) : '../contact.html';
  if (!first) track('snap_pick_view', { slot: state.idx + 1, id: p.id });
}
$('prev').addEventListener('click', () => select(state.idx - 1));
$('next').addEventListener('click', () => select(state.idx + 1));
document.addEventListener('keydown', e => {
  if ($('results').hidden || !$('stub').hidden) return;
  if (e.key === 'ArrowLeft') select(state.idx - 1);
  if (e.key === 'ArrowRight') select(state.idx + 1);
});
// Swipe between picks.
(() => {
  let x0 = null, y0 = 0;
  const st = $('rStage');
  st.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; x0 = e.clientX; y0 = e.clientY; });
  st.addEventListener('pointerup', e => {
    if (x0 == null) return;
    const dx = e.clientX - x0, dy = e.clientY - y0; x0 = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) select(state.idx + (dx < 0 ? 1 : -1));
  });
  st.addEventListener('pointercancel', () => { x0 = null; });
})();
$('buyBtn').addEventListener('click', () => track('snap_buy_click', { slot: state.idx + 1, id: state.picks[state.idx].id }));

/* ---------------- Swatches: testing stub ---------------- */
$('swatchBtn').addEventListener('click', () => {
  track('snap_swatches_click', { picks: state.picks.map(p => p.id), viewing: state.idx + 1 });
  $('stubList').replaceChildren(...state.picks.map(p => {
    const li = document.createElement('li'), dot = document.createElement('i');
    dot.style.backgroundColor = p.hex;
    if (p.swatch) dot.style.backgroundImage = `url(../swatches/${p.swatch}.webp)`;
    li.append(dot, document.createTextNode(`${productName(p)} in ${p.color}`));
    return li;
  }));
  $('stub').hidden = false; $('stubClose').focus();
});
const closeStub = () => { $('stub').hidden = true; $('swatchBtn').focus(); };
$('stubClose').addEventListener('click', closeStub);
$('stub').addEventListener('click', e => { if (e.target === $('stub')) closeStub(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('stub').hidden) closeStub(); });

/* ---------------- From a text: /snap/?t=TOKEN ---------------- */
// Dana texted a link: load the customer's photo, window and picks from the Worker and go straight to the results.
async function fromDana(token) {
  show('working');
  ['room', 'picks', 'hang'].forEach(k => step(k, ''));
  try {
    const r = await fetch(`${BASE}/dana/view?t=${encodeURIComponent(token)}`);
    if (!r.ok) throw new Error('view ' + r.status);
    const v = await r.json();
    // fetch() (not <img src>) so the CORS headers apply and the canvas isn't tainted.
    const ir = await fetch(v.image);
    if (!ir.ok) throw new Error('img ' + ir.status);
    const img = await loadImg(URL.createObjectURL(await ir.blob()));
    state.photo = toCanvas(img); state.sample = false;
    state.corners = validQuad(v.corners) ? v.corners : DEFAULT_CORNERS.map(p => p.slice());
    const base = buildPlate(state.photo, state.corners);
    paintWorking(photoView(state.photo, state.corners).canvas);
    step('picks', 'ok'); step('room', 'on');
    const t0 = Date.now();
    state.room = await tidyPlate(base);
    step('room', 'ok'); if (state.room.tidy) paintWorking(state.room.canvas);
    const n = normalizePicks({ room: v.room, picks: v.picks, opening: v.opening, note: v.note });
    state.picks = n.picks; state.room_type = n.room; state.note = n.note;
    step('hang', 'on');
    await buildViews();
    const left = 1200 - (Date.now() - t0); if (left > 0) await sleep(left);
    step('hang', 'ok');
    if (await openStudio(state.room, state.picks)) return;
    showResults();
    track('snap_from_text', { picks: state.picks.map(p => p.id) });
  } catch (e) {
    console.error(e);
    show('start');
    $('err').textContent = "That link has expired or didn't load. Snap your window again, or text Dana."; $('err').hidden = false;
  }
}

const qs = new URLSearchParams(location.search);
if (qs.get('t') && BASE) fromDana(qs.get('t'));
// ?sample opens the sample room straight away (handy for ads and testing).
else if (qs.has('sample')) $('sample').click();
