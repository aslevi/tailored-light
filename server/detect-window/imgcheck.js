// Server-side "did the AI keep the room?" check for Dana's rendered pictures (no canvas in Workers).
// Cloudflare Images shrinks both pictures to a tiny PNG grid; we decode the PNG here (DecompressionStream) and
// compare tone and color outside the window, the same test /snap/ runs in the browser (snap.js sameRoom).
const GW = 48, GH = 36;

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
// Minimal PNG decoder: 8-bit RGB or RGBA, non-interlaced (what Cloudflare Images outputs).
export async function decodePng(buf) {
  const b = new Uint8Array(buf), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 8, w = 0, h = 0, ct = 0;
  const idat = [];
  while (p < b.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    const data = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = dv.getUint32(p + 8); h = dv.getUint32(p + 12); ct = b[p + 17]; if (b[p + 16] !== 8 || b[p + 20] !== 0) throw new Error('png format'); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : ct === 0 ? 1 : 0;
  if (!bpp) throw new Error('png color type ' + ct);
  const raw = await inflate(new Uint8Array(await new Blob(idat).arrayBuffer()));
  const stride = w * bpp, out = new Uint8Array(w * h * 3), prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) out[(y * w + x) * 3 + k] = bpp === 1 ? cur[x] : cur[x * bpp + k];
    prev.set(cur);
  }
  return { w, h, rgb: out };
}
async function grid(env, bytes) {
  const r = await env.IMAGES.input(new Blob([bytes]).stream()).transform({ width: GW, height: GH, fit: 'squeeze' }).output({ format: 'image/png' });
  return decodePng(await r.response().arrayBuffer());
}
// corners: the window's 4 corners as 0-1 fractions of the original photo (or null). Returns {ok, ...numbers}.
export async function sameRoomServer(env, originalBytes, renderedBytes, corners) {
  if (!env.IMAGES) return { ok: true, skipped: 'no_images_binding' };
  const [A, B] = await Promise.all([grid(env, originalBytes), grid(env, renderedBytes)]);
  if (A.w !== B.w || A.h !== B.h) return { ok: true, skipped: 'size' };
  let x0 = 0.3, x1 = 0.7, y0 = 0.15, y1 = 0.65;
  if (corners) { x0 = Math.min(...corners.map(c => c[0])); x1 = Math.max(...corners.map(c => c[0])); y0 = Math.min(...corners.map(c => c[1])); y1 = Math.max(...corners.map(c => c[1])); }
  const padX = (x1 - x0) * 0.15, padTop = (y1 - y0) * 0.9, padBot = (y1 - y0) * 0.12;
  const tone = [], hue = [];
  for (let gy = 0; gy < A.h; gy++) for (let gx = 0; gx < A.w; gx++) {
    const fx = (gx + 0.5) / A.w, fy = (gy + 0.5) / A.h;
    if (fx > x0 - padX && fx < x1 + padX && fy > y0 - padTop && fy < y1 + padBot) continue;
    const i = (gy * A.w + gx) * 3, a = A.rgb, b = B.rgb;
    const la = a[i] + a[i + 1] + a[i + 2] + 1, lb = b[i] + b[i + 1] + b[i + 2] + 1;
    tone.push(Math.abs(la - lb) / 3);
    hue.push((Math.abs(a[i] / la - b[i] / lb) + Math.abs(a[i + 1] / la - b[i + 1] / lb) + Math.abs(a[i + 2] / la - b[i + 2] / lb)) * 255);
  }
  if (tone.length < 50) return { ok: true, cells: tone.length };
  const q = (arr, f) => [...arr].sort((m, n) => m - n)[Math.floor(arr.length * f)];
  const r = { tone: Math.round(q(tone, 0.5)), toneP80: Math.round(q(tone, 0.8)), hue: Math.round(q(hue, 0.5)), hueP80: Math.round(q(hue, 0.8)), cells: tone.length };
  // Same limits as /snap/, a little looser on tone: renders re-light the whole photo slightly.
  r.ok = r.tone < 28 && r.toneP80 < 50 && r.hue < 14 && r.hueP80 < 28;
  return r;
}
