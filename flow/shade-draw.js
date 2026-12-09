// Draw a shade onto a straightened room photo (2D canvas, daytime). Used by /snap/ to show Dana's picks.
// Same look as Try on your window (try-your-window/try.js), minus the perspective warp and night mode:
// the room plate is already straight, so the shade is a plain rectangle over the window.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function shade(hex, k) {
  const n = parseInt(String(hex).slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const f = v => Math.round(clamp(k < 0 ? v * (1 + k) : v + (255 - v) * k, 0, 255));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

// How each fabric handles daylight. alpha: how much it hides the view; glow: light coming through.
export function optics(o) {
  if (o.light === 'blackout') return { alpha: 1, glow: 0.04 };
  if (o.light === 'sheer') return { alpha: 0.55, glow: 0.4 };
  if (o.light === 'screen') return { alpha: 0.8, glow: 0.6 };
  if (o.type === 'woven') return { alpha: 0.9, glow: 0.55 };
  if (o.type === 'zebra') return { alpha: 1, glow: clamp((1 - o.block) * 1.4, 0.2, 0.6) };
  return { alpha: 1, glow: clamp((1 - o.block) * 1.4, 0.2, 0.7) };
}

// Swatch photos -> mirrored, seamless 400px tiles. Resolves to the tile canvas, or null if it can't load.
const tiles = new Map();
export function loadTile(o, root = '../') {
  if (!o.swatch) return Promise.resolve(null);
  if (tiles.has(o.swatch)) return tiles.get(o.swatch);
  const p = new Promise(res => {
    const img = new Image();
    img.onload = () => {
      const s = 200, cv = document.createElement('canvas'); cv.width = cv.height = s * 2;
      const x = cv.getContext('2d'), rotate = o.swatch.startsWith('ticking-stripe');
      for (let i = 0; i < 4; i++) {
        x.save(); x.translate((i & 1) ? s * 2 : 0, (i & 2) ? s * 2 : 0); x.scale((i & 1) ? -1 : 1, (i & 2) ? -1 : 1);
        if (rotate) { x.translate(s, 0); x.rotate(Math.PI / 2); }
        x.drawImage(img, 0, 0, s, s); x.restore();
      }
      res(cv);
    };
    img.onerror = () => res(null);
    img.src = `${root}swatches/${o.swatch}.webp`;
  });
  tiles.set(o.swatch, p);
  return p;
}

function fabricPattern(ctx, o, tile, W) {
  // A swatch scan covers a few inches of fabric; a window is a few feet. Draw it at roughly that scale so it reads as
  // a weave, not a printed pattern.
  const size = Math.max(20, Math.round(W / 10));
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const x = cv.getContext('2d');
  if (o.type === 'woven' && !tile) {
    x.fillStyle = o.hex; x.fillRect(0, 0, size, size);
    let y = 0, seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    while (y < size) {
      const h = 2 + rnd() * 2.6;
      x.fillStyle = shade(o.hex, (rnd() - 0.5) * 0.34); x.fillRect(0, y, size, h);
      x.fillStyle = 'rgba(0,0,0,.18)'; x.fillRect(0, y + h - 0.6, size, 0.6);
      y += h;
    }
  } else if (tile) {
    // Base color plus the scanned texture at reduced contrast: the color stays true and the weave stays subtle.
    x.fillStyle = o.hex; x.fillRect(0, 0, size, size);
    x.globalAlpha = 0.55; x.drawImage(tile, 0, 0, size, size); x.globalAlpha = 1;
  } else {
    x.fillStyle = o.hex; x.fillRect(0, 0, size, size);
    for (let i = 0; i < size; i += 2) { x.fillStyle = `rgba(0,0,0,${0.025 + 0.02 * Math.sin(i * 1.7)})`; x.fillRect(0, i, size, 1); }
  }
  return ctx.createPattern(cv, 'repeat');
}

function hemBar(ctx, W, y, h, hex) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, shade(hex, 0.18)); g.addColorStop(0.5, shade(hex, -0.06)); g.addColorStop(1, shade(hex, -0.3));
  ctx.fillStyle = g; ctx.fillRect(0, y, W, h);
}
function cassette(ctx, W, rail) {
  const g = ctx.createLinearGradient(0, 0, 0, rail);
  g.addColorStop(0, '#F7F3EC'); g.addColorStop(0.55, '#ECE6DC'); g.addColorStop(1, '#D9D1C5');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, rail);
  ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(0, rail - 1.5, W, 1.5);
}
function sideShade(ctx, W, y0, y1) {
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(0,0,0,.10)'); g.addColorStop(0.06, 'rgba(0,0,0,0)');
  g.addColorStop(0.94, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.10)');
  ctx.fillStyle = g; ctx.fillRect(0, y0, W, y1 - y0);
}

// The shade as a transparent W × H canvas (W, H = window size in pixels). drop: 0 = up, 1 = all the way down.
export function shadeCanvas(o, tile, W, H, drop = 0.66) {
  W = Math.max(8, Math.round(W)); H = Math.max(8, Math.round(H));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), fill = fabricPattern(ctx, o, tile, W), op = optics(o), hex = o.hex;
  let bottom;
  if (o.type === 'roller' || o.type === 'zebra') {
    const rail = clamp(H * 0.05, 8, 34), hem = clamp(H * 0.018, 4, 12);
    const L = rail + hem + (H - rail - hem) * drop;
    ctx.globalAlpha = op.alpha;
    if (o.type === 'roller') {
      ctx.fillStyle = fill; ctx.fillRect(0, rail, W, L - rail);
    } else {
      const pitch = clamp(W / 11, 14, 70), solid = pitch * 0.56;
      ctx.globalAlpha = 0.3; ctx.fillStyle = shade(hex, 0.45); ctx.fillRect(0, rail, W, L - rail);
      ctx.globalAlpha = 1;
      for (let y = L - hem - solid; y > rail - pitch; y -= pitch) {
        const a = Math.max(rail, y), b = Math.min(L, y + solid);
        if (b > a) { ctx.fillStyle = fill; ctx.fillRect(0, a, W, b - a); }
      }
    }
    ctx.globalAlpha = op.alpha; sideShade(ctx, W, rail, L);
    ctx.globalAlpha = 1;
    hemBar(ctx, W, L - hem, hem, o.type === 'zebra' ? '#E6E0D6' : hex);
    cassette(ctx, W, rail);
    bottom = L;
  } else {
    // Roman / woven: six soft folds that gather from the bottom.
    const count = 6, step = H / count, gap = clamp(H * 0.035, 5, 22), stack = count * gap, top = clamp(H * 0.03, 5, 18);
    const L = top + stack + (H - top - stack) * drop;
    const bounds = []; for (let i = 0; i <= count; i++) bounds.push(Math.min(top + i * step, L - (count - i) * gap));
    bounds[0] = top;
    ctx.globalAlpha = op.alpha; ctx.fillStyle = fill; ctx.fillRect(0, 0, W, L);
    let g = ctx.createLinearGradient(0, 0, 0, top);
    g.addColorStop(0, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(0,0,0,.16)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, top);
    for (let i = 0; i < count; i++) {
      const y0 = bounds[i], y1 = bounds[i + 1], span = y1 - y0;
      if (span <= 0.5) continue;
      const k = 0.35 + 0.65 * clamp((step - span) / (step - gap), 0, 1);
      g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, `rgba(0,0,0,${0.14 * k})`);
      g.addColorStop(0.18, `rgba(255,255,255,${0.05 + 0.08 * k})`);
      g.addColorStop(0.86, `rgba(0,0,0,${0.06 + 0.10 * k})`);
      g.addColorStop(1, `rgba(0,0,0,${0.16 + 0.18 * k})`);
      ctx.fillStyle = g; ctx.fillRect(0, y0, W, span);
      ctx.fillStyle = `rgba(0,0,0,${0.18 + 0.12 * k})`; ctx.fillRect(0, y1 - 1.2, W, 1.2);
    }
    sideShade(ctx, W, 0, L);
    bottom = L;
  }
  // Daylight coming through the fabric: a warm lift on the painted pixels only.
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-atop';
  const lg = ctx.createLinearGradient(0, 0, 0, bottom);
  lg.addColorStop(0, `rgba(255,246,228,${op.glow * 0.22})`); lg.addColorStop(1, `rgba(255,246,228,${op.glow * 0.34})`);
  ctx.fillStyle = lg; ctx.fillRect(0, 0, W, bottom);
  ctx.globalCompositeOperation = 'source-over';
  return cv;
}

// Room (canvas/image) + window rect [x0,y0,x1,y1] in room pixels -> new canvas of size outW wide.
export function composeRoom(room, win, o, tile, outW, drop) {
  const rw = room.width || room.naturalWidth, rh = room.height || room.naturalHeight, sc = outW / rw;
  const cv = document.createElement('canvas'); cv.width = Math.round(outW); cv.height = Math.round(rh * sc);
  const ctx = cv.getContext('2d');
  ctx.drawImage(room, 0, 0, cv.width, cv.height);
  const [x0, y0, x1, y1] = win.map(v => v * sc), w = x1 - x0, h = y1 - y0;
  // A little soft shadow under the shade so it sits in the window.
  ctx.save(); ctx.shadowColor = 'rgba(40,25,15,.22)'; ctx.shadowBlur = Math.max(2, w * 0.012); ctx.shadowOffsetY = Math.max(1, h * 0.006);
  ctx.drawImage(shadeCanvas(o, tile, w, h, drop), x0, y0, w, h);
  ctx.restore();
  return cv;
}
