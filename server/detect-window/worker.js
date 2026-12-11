// detect-window: a tiny Cloudflare Worker for "Try on your window".
// POST a JPEG (raw body, Content-Type: image/jpeg, <= 300 KB) and get back the window corners:
//   200 {"windows":[{"corners":[[x,y],[x,y],[x,y],[x,y]],"confidence":0.9}], "ms": 1830}
// Corners are normalized 0-1, ordered top-left, top-right, bottom-right, bottom-left, best window first.
// The photo is passed straight to the model and never stored or logged.
//
// POST /restyle  (raw JPEG, the 1536 × 1024 "room plate" built on the phone, <= 1.5 MB)
//   An image model restyles the room around the window (tidier, nicer, bare window), then the window is found
//   again in the result, because image models move things a little.
//   200 {"image":"data:image/...;base64,...","windows":[...same as above...],"floor":0.82|null,"ms":21000}
//
// POST /tidy  (raw JPEG, <= 1.5 MB) like /restyle, but a minimal edit of the real photo: removes the existing window
//   treatment and loose clutter, repaints stretched edges, changes nothing else. Send the 3:2 room plate.
//   Same response as /restyle.
//
// POST /picks  (raw JPEG, a small copy of the customer's straightened room, <= 300 KB)
//   Dana picks 3 shades for this room from our catalog (flow/pick-options.js), each with a one-line reason.
//   200 {"room":"bedroom","picks":[{"id":"roller|Flax|Cream","reason":"..."}, ...], "fallback":false, "ms":3200}
//   Picks are always 3 real catalog options; if the model fails, fallback picks come back with "fallback":true.
//
// Env (picks): PICKS_MODEL (optional, comma-separated, tried in order; default below)
//              PICKS_LIMITER (optional rate-limit binding, see wrangler.toml)
//
// Env (restyle): RESTYLE_MODEL (optional, comma-separated, tried in order; default google/gemini-3.1-flash-lite-image)
//                RESTYLE_LIMITER (optional rate-limit binding, see wrangler.toml)
//
// Env: OPENROUTER_API_KEY (secret, required), MODEL (optional), ALLOWED_ORIGINS (optional, comma separated),
//      PROVIDER_ORDER (optional, comma separated OpenRouter provider slugs to try first; falls back to any other).

import { optionLines, normalizePicks, optionById } from '../../flow/pick-options.js';
import { isDanaPath, handleDana, adminImage, runFollowups, onMessage, loadThread, getGuide } from './dana.js';
import { runSelftest } from './selftest.js';

const DEFAULT_MODEL = 'google/gemma-4-26b-a4b-it';
// Dana's taste: Claude Haiku first (good at following the "3 different picks" brief), Gemma as the cheap backup.
const DEFAULT_PICKS_MODEL = 'anthropic/claude-haiku-5.5,google/gemma-4-26b-a4b-it';
const PICKS_TIMEOUT_MS = 20000;
const PICKS_PROMPT = "You are Dana, the designer at Hello Shade, a custom window shade company. This is a customer's photo " +
  'of their room, straightened so the window faces the camera. Pick exactly 3 shades for this window from the list below. ' +
  'The customer will choose one, so make the 3 genuinely different:\n' +
  '1. The best fit: the shade you would recommend first for this room.\n' +
  '2. A different light level: e.g. blackout for a bedroom or nursery, or a lighter, softer option for a living space.\n' +
  '3. The wildcard: more texture or character (a woven, a stripe, a Roman), still believable for this home.\n' +
  'Use at least 2 different shade types. Match colors to the walls, trim, floor and furniture you can see; ' +
  'quiet neutrals beat loud colors unless the room is bold. For each pick write one short reason (under 80 characters) ' +
  'the way a friendly designer would text it, specific to what you see in this room (name a color, material or object). ' +
  'No prices in the reasons. Also say what room this is (bedroom, nursery, living room, kitchen, bathroom, home office, ' +
  'dining room or other).\n' +
  'Also say what the opening is: "window"; "door" for a sliding glass door, patio door or French door (glass down to the floor, ' +
  'door handles or tracks); or "wide" for a window wider than about 8 feet. For a door or wide opening, pick ONLY roller or zebra ' +
  'shades (Romans and wovens stack deep, hang heavy and block a door), and add a "note" under 120 characters saying it will be ' +
  'rollers mounted above the frame, split into 2-3 side by side if it is wider than 8 feet, and that Dana will confirm with the width.\n' +
  'Reply with JSON only, no prose: {"room":"...","opening":"window|door|wide","note":"","picks":[{"id":"<exact id from the list>","reason":"..."}]}\n\n' +
  'Options (id · light · color hex · price):\n';
const DEFAULT_ORIGINS = 'https://helloshade.co';
const MAX_BYTES = 300 * 1024;
const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_WINDOWS = 6;
const RESTYLE_MAX_BYTES = 1536 * 1024;
const RESTYLE_TIMEOUT_MS = 90000;
// Cheapest Google image model on OpenRouter (Nov 2026): ~1,120 image tokens × $30/M ≈ $0.034 per room.
// Gemini 3 Pro Image (tested, best) is ≈ $0.13; openai/gpt-5-image-mini is ≈ $0.01 but redraws more of the scene.
const DEFAULT_RESTYLE_MODEL = 'google/gemini-3.1-flash-lite-image';
// Tested Nov 2026 on a cluttered, angled bedroom photo: keeps the window and its view, removes clutter,
// fills the edges, squares up the room. The window still drifts a few percent, so we re-detect it after.
const RESTYLE_PROMPT = "This is a customer's photo of their room, already straightened so the window faces the camera. " +
  'Turn it into a beautiful, calm, professionally styled interior photo of the same room, shot straight-on at eye level ' +
  'like a magazine photo. STRICT RULES: keep the window exactly where it is, at exactly the same size, position and ' +
  'proportions in the frame; keep the same window type, trim, sill and the view outside. The window must stay completely ' +
  'bare: no curtains, blinds, shades or valances. Fill any smeared or blank areas near the edges with a natural ' +
  'continuation of the room. Remove clutter (laundry, cables, mess) and tidy the room; you may add a few tasteful pieces ' +
  'of furniture, a rug, a plant and a soft fresh wall color, keeping it believable for this home. Keep some floor visible ' +
  'below the window. A bright, warm, sunny day outside, with soft daylight filling the room. Photorealistic, no text, no people.';
// "Tidy" (used by /snap/ and Dana's links): a minimal edit of the customer's real photo. The window treatment goes
// (customers often text because theirs is broken), loose clutter goes, nothing else changes.
const TIDY_PROMPT = "Edit this photo of a customer's room as little as possible. It will be used to preview new window shades, " +
  'so it must still look exactly like their room.\n' +
  'DO:\n' +
  '1. Remove every existing window treatment: shades, blinds, curtains, drapes, valances, rods and brackets, including ' +
  'broken or crooked ones. Rebuild what was behind them so it matches what is visible: the same window glass and grilles, ' +
  'the same trim and casing, the same wall paint. The window must end up completely bare.\n' +
  '2. Remove small loose clutter: bottles, cups, papers, cables, chargers, clothes, bags, hats. Smooth messy bedding a little.\n' +
  '3. Slightly even out the exposure so the room looks naturally lit.\n' +
  '4. The photo was straightened, so some areas near the edges may be stretched or smeared. Repaint only those areas as a ' +
  'natural continuation of the same walls, floor, ceiling and furniture that are visible.\n' +
  'DO NOT CHANGE: the wall color or paint, the trim, the flooring, rugs, the ceiling, any furniture (keep every piece ' +
  'exactly as it is: same type, size, color, position), artwork and decor, the bedding pattern and colors, the window ' +
  "size, shape and position, the view outside, the camera angle, the framing and the crop. Do not add anything. " +
  'Same composition, same aspect ratio. Photorealistic, no text.';
const FLOOR_ASK = ' Also add "floor": the y coordinate (same scale) of the line where the back wall meets the floor, ' +
  'directly below the window, or null if the floor is not visible.';

// Prompt "A" for models that return clean 0-1 decimals (Claude). Gemini and Gemma models are more reliable with
// their native 0-1000 integer scale (prompt "C" in the benchmark), so they get that wording instead.
const ASK = 'Find every window in this photo. For each window return the 4 inside corners of the window opening: ' +
  'the inner edge of the trim/casing, i.e. the area an inside-mounted window shade would fill ' +
  '(include the sash frame; ignore any existing shade or blind and use the opening behind it). ' +
  'Order corners top-left, top-right, bottom-right, bottom-left as seen in the image. ';
const PROMPT_UNIT = ASK +
  'Coordinates are normalized 0-1 (x = fraction of image width from left, y = fraction of height from top). ' +
  'Skip windows that are mostly cut off by the image edge. Largest window first. ' +
  'Reply with JSON only, no prose: {"windows":[{"corners":[[x,y],[x,y],[x,y],[x,y]],"confidence":0.0}]}';
const PROMPT_1000 = ASK +
  'Follow the perspective; corners need not form a rectangle. Coordinates are integers 0-1000: ' +
  'x = 1000*distance from left edge/width, y = 1000*distance from top edge/height. ' +
  'Skip windows mostly cut off by the image edge. Largest window first. ' +
  'Reply with JSON only: {"windows":[{"corners":[[x,y],[x,y],[x,y],[x,y]],"confidence":0.0}]}';

export default {
  // ":17 every hour": Dana's follow-ups. "Every 20 min, 7-10 UTC" (2-5am New York): one robot customer per run,
  // 12 a night. One per run keeps each run under Cloudflare's limit on outbound requests.
  async scheduled(event, env, ctx) {
    if (event.cron === '17 * * * *') { ctx.waitUntil(runFollowups(env)); return; }
    if (env.SELFTEST === 'off') return;
    const t = new Date(event.scheduledTime || Date.now());
    const slot = (t.getUTCHours() - 7) * 3 + Math.floor(t.getUTCMinutes() / 20);
    ctx.waitUntil(runSelftest(env, { onMessage, loadThread, getGuide, helpers: { detect, toBase64 }, origin: 'https://hs-detect-window.arieh-s-levi.workers.dev' }, { count: 1, batch: slot }).catch(e => console.log('selftest', e)));
  },
  async fetch(request, env, ctx) {
    // Dana by text (webhooks, admin inbox, /snap/ views) has its own auth and CORS: see dana.js.
    const danaPath = new URL(request.url).pathname.replace(/\/+$/, '');
    if (isDanaPath(danaPath)) {
      if (danaPath.startsWith('/dana/img/')) { const a = await adminImage(request, env); if (a) return a; }
      return handleDana(request, env, ctx, { detect, toBase64 });
    }
    const origins = (env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map(s => s.trim()).filter(Boolean);
    const origin = request.headers.get('Origin') || '';
    const allowed = origins.includes(origin);
    const cors = allowed ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-HS-Debug',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    } : { 'Vary': 'Origin' };
    const reply = (status, body) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
    });

    if (request.method === 'OPTIONS') return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    if (!allowed) return reply(403, { error: 'origin_not_allowed' });
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    if (!env.OPENROUTER_API_KEY) return reply(500, { error: 'not_configured' });

    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    const tidy = path === '/tidy', restyle = path === '/restyle' || tidy, picks = path === '/picks';
    const limit = restyle ? RESTYLE_MAX_BYTES : MAX_BYTES;
    const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (type !== 'image/jpeg') return reply(415, { error: 'send_image_jpeg' });
    const declared = Number(request.headers.get('Content-Length') || 0);
    if (declared > limit) return reply(413, { error: 'too_large', max_bytes: limit });
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > limit) return reply(413, { error: 'too_large', max_bytes: limit });
    if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return reply(400, { error: 'not_a_jpeg' });

    const t0 = Date.now();
    if (picks) {
      if (env.PICKS_LIMITER) {
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        const { success } = await env.PICKS_LIMITER.limit({ key: ip });
        if (!success) return reply(429, { error: 'slow_down' });
      }
      const got = await pickShades('data:image/jpeg;base64,' + toBase64(bytes), env);
      const out = got.answer ? normalizePicks(got.answer) : normalizePicks({});
      // Only ids and reasons go back; the page looks up names, colors and prices in the same catalog.
      const body = { room: out.room, opening: out.opening, note: out.note, picks: out.picks.map(p => ({ id: p.id, reason: p.reason })), fallback: !got.answer || out.fallback, model: got.model || null, ms: Date.now() - t0 };
      if (request.headers.get('X-HS-Debug') === '1') body.debug = got.tries;
      return reply(200, body);
    }
    if (restyle) {
      // Spend guard: a few restyles per minute per visitor (binding is optional).
      if (env.RESTYLE_LIMITER) {
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        const { success } = await env.RESTYLE_LIMITER.limit({ key: ip });
        if (!success) return reply(429, { error: 'slow_down' });
      }
      const img = await restyleImage('data:image/jpeg;base64,' + toBase64(bytes), env, tidy);
      if (img.error) return reply(img.status, { error: img.error });
      const found = await detect(img.url, env, true);
      // The picture is still useful without corners (the page falls back to where it placed the window).
      return reply(200, { image: img.url, windows: found.windows || [], floor: found.floor ?? null, ms: Date.now() - t0 });
    }
    const found = await detect('data:image/jpeg;base64,' + toBase64(bytes), env, false);
    if (found.error) return reply(found.status, { error: found.error });
    return reply(200, { windows: found.windows, ms: Date.now() - t0 });
  },
};

// Ask the vision model for window corners (and optionally the floor line). Returns {windows, floor} or {error, status}.
async function detect(imageUrl, env, withFloor) {

    const model = env.MODEL || DEFAULT_MODEL;
    // Gemma (open-weights, no reasoning mode) and Gemini both use the 0-1000 integer prompt and parsing.
    const gemma = model.startsWith('google/gemma');
    const gemini = model.startsWith('google/') && !gemma;
    const scale1000 = gemma || gemini;
    const body = {
      model,
      temperature: 0,
      max_tokens: model.includes('sonnet') ? 1500 : gemini ? 800 : 400,
      messages: [{
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: imageUrl } },
          { type: 'text', text: (scale1000 ? PROMPT_1000 : PROMPT_UNIT) + (withFloor ? FLOOR_ASK : '') },
        ],
      }],
    };
    // Reasoning off where allowed. Sonnet 5.5 and Gemini 3.x refuse "off", so ask for the least they allow.
    // Gemma gets no reasoning field at all.
    if (!gemma) body.reasoning = gemini ? { effort: 'minimal' } : model.includes('sonnet') ? { effort: 'low' } : { enabled: false };
    // Provider routing: Gemma 4 is served by many hosts with very different speed (benchmark Oct 2026:
    // Makora p90 ~1.4 s, Parasail ~2.1 s, Google Vertex/AkashML ~3.8 s; accuracy the same). Try the fast ones first.
    const order = (env.PROVIDER_ORDER || (gemma ? 'makora,parasail' : '')).split(',').map(s => s.trim()).filter(Boolean);
    if (order.length) body.provider = { order, allow_fallbacks: true };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
    let text = '';
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'Authorization': 'Bearer ' + env.OPENROUTER_API_KEY,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://helloshade.co',
          'X-Title': 'Hello Shade try on',
        },
        body: JSON.stringify(body),
      });
      if (!r.ok) return { error: 'upstream', status: 502 };
      const j = await r.json();
      text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    } catch (e) {
      const timeout = e && e.name === 'AbortError';
      return { error: timeout ? 'upstream_timeout' : 'upstream', status: timeout ? 504 : 502 };
    } finally {
      clearTimeout(timer);
    }
    const windows = parseWindows(text, scale1000);
    let floor = null;
    const fm = /"?floor"?\s*:\s*(-?\d*\.?\d+)/.exec(text);
    if (withFloor && fm) { const v = Number(fm[1]); floor = clamp01(scale1000 || v > 1.5 ? v / 1000 : v); }
    return { windows, floor };
}

// Ask vision models for 3 picks, in order, until one gives 3 valid catalog picks.
// Returns { answer, model, tries }: answer is the best parsed JSON (or null), tries says what each model did.
async function pickShades(imageUrl, env) {
  const models = (env.PICKS_MODEL || DEFAULT_PICKS_MODEL).split(',').map(s => s.trim()).filter(Boolean);
  const prompt = PICKS_PROMPT + optionLines();
  let best = null, bestModel = null, bestValid = -1;
  const tries = [];
  for (const model of models) {
    const gemma = model.startsWith('google/gemma'), gemini = model.startsWith('google/') && !gemma;
    const body = {
      model, temperature: 0.4, max_tokens: 600,
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: imageUrl } },
        { type: 'text', text: prompt },
      ] }],
    };
    if (!gemma) body.reasoning = gemini ? { effort: 'minimal' } : { enabled: false };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PICKS_TIMEOUT_MS);
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', signal: ctrl.signal,
        headers: {
          'Authorization': 'Bearer ' + env.OPENROUTER_API_KEY, 'Content-Type': 'application/json',
          'HTTP-Referer': 'https://helloshade.co', 'X-Title': 'Hello Shade picks',
        },
        body: JSON.stringify(body),
      });
      if (!r.ok) { tries.push({ model, status: r.status }); continue; }
      const j = await r.json();
      const text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
      const parsed = parseJsonObject(text);
      const valid = parsed && Array.isArray(parsed.picks) ? validCount(parsed) : 0;
      tries.push({ model, valid, raw: String(text).slice(0, 1200) });
      if (parsed && valid > bestValid) { best = parsed; bestModel = model; bestValid = valid; }
      if (valid >= 3) break;
    } catch (e) {
      tries.push({ model, error: e && e.name === 'AbortError' ? 'timeout' : 'network' });
    } finally {
      clearTimeout(timer);
    }
  }
  return { answer: best, model: bestModel, tries };
}
// How many of the model's picks are real, different catalog shades (0-3).
function validCount(parsed) {
  const fams = new Set();
  for (const p of parsed.picks || []) { const o = optionById(p && p.id); if (o) fams.add(o.type + '|' + o.family); }
  return Math.min(3, fams.size);
}
// Lenient JSON: strip ``` fences and prose around the first {...} block.
export function parseJsonObject(text) {
  const t = String(text || ''), a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

// Image model via OpenRouter: returns {url: data URL} or {error, status}.
async function restyleImage(dataUrl, env, tidy = false) {
  const models = (env.RESTYLE_MODEL || DEFAULT_RESTYLE_MODEL).split(',').map(s => s.trim()).filter(Boolean);
  let last = { error: 'not_configured', status: 500 };
  for (const model of models) {
    last = await restyleWith(model, dataUrl, env, tidy);
    if (last.url || last.error === 'upstream_timeout') return last;
  }
  return last;
}
async function restyleWith(model, dataUrl, env, tidy = false) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RESTYLE_TIMEOUT_MS);
  try {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Authorization': 'Bearer ' + env.OPENROUTER_API_KEY,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://helloshade.co',
        'X-Title': 'Hello Shade your room',
      },
      body: JSON.stringify({
        model,
        modalities: ['image', 'text'],
        image_config: { aspect_ratio: '3:2' },
        messages: [{ role: 'user', content: [
          { type: 'image_url', image_url: { url: dataUrl } },
          { type: 'text', text: tidy ? TIDY_PROMPT : RESTYLE_PROMPT },
        ] }],
      }),
    });
    if (!r.ok) return { error: 'upstream', status: 502 };
    const j = await r.json();
    const msg = j.choices && j.choices[0] && j.choices[0].message;
    const url = msg && msg.images && msg.images[0] && msg.images[0].image_url && msg.images[0].image_url.url;
    if (!url || !/^data:image\//.test(url)) return { error: 'no_image', status: 502 };
    return { url };
  } catch (e) {
    const timeout = e && e.name === 'AbortError';
    return { error: timeout ? 'upstream_timeout' : 'upstream', status: timeout ? 504 : 502 };
  } finally {
    clearTimeout(timer);
  }
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const NUM = '(-?\\d+(?:\\.\\d+)?)';
const PT = `\\[\\s*${NUM}\\s*,\\s*${NUM}\\s*\\]`;
const QUAD = new RegExp(`\\[\\s*${PT}\\s*,\\s*${PT}\\s*,\\s*${PT}\\s*,\\s*${PT}\\s*\\]([^\\[\\]]{0,80})`, 'g');
const CONF = /"?confidence"?\s*:\s*(\d*\.?\d+)/;

// Lenient: models sometimes wrap JSON in ``` fences or emit slightly broken JSON, so pull out every
// 4-point array (and the confidence that follows it) with a regex instead of trusting JSON.parse.
export function parseWindows(text, scale1000) {
  const raw = [];
  for (const m of String(text || '').matchAll(QUAD)) {
    const v = m.slice(1, 9).map(Number);
    const c = CONF.exec(m[9] || '');
    raw.push({ pts: [[v[0], v[1]], [v[2], v[3]], [v[4], v[5]], [v[6], v[7]]], confidence: c ? Number(c[1]) : 0.5 });
  }
  if (!raw.length) return [];
  const max = Math.max(...raw.flatMap(w => w.pts.flat().map(Math.abs)));
  const div = scale1000 || max > 1.5 ? 1000 : 1;
  const out = [];
  for (const w of raw) {
    const pts = order(w.pts.map(([x, y]) => [clamp01(x / div), clamp01(y / div)]));
    const area = polyArea(pts);
    if (area < 0.002 || !convex(pts)) continue; // degenerate or self-crossing: drop it
    out.push({ corners: pts.map(([x, y]) => [round4(x), round4(y)]), confidence: round4(clamp01(w.confidence)), area });
  }
  // Best first: big, confident windows. Drop near-duplicates of a window already kept.
  out.sort((a, b) => b.area * (0.5 + b.confidence) - a.area * (0.5 + a.confidence));
  const kept = [];
  for (const w of out) {
    if (kept.some(k => centerDist(k.corners, w.corners) < 0.04)) continue;
    kept.push(w);
    if (kept.length >= MAX_WINDOWS) break;
  }
  return kept.map(({ corners, confidence }) => ({ corners, confidence }));
}

const clamp01 = v => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
const round4 = v => Math.round(v * 10000) / 10000;
function order(p) {
  // Top-left, top-right, bottom-right, bottom-left: sort clockwise around the center, start nearest the top-left.
  const cx = p.reduce((s, q) => s + q[0], 0) / 4, cy = p.reduce((s, q) => s + q[1], 0) / 4;
  const s = p.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let i = 0;
  for (let k = 1; k < 4; k++) if (s[k][0] + s[k][1] < s[i][0] + s[i][1]) i = k;
  return s.slice(i).concat(s.slice(0, i));
}
function polyArea(p) {
  let a = 0;
  for (let i = 0; i < 4; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % 4]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}
function convex(p) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = p[i], [bx, by] = p[(i + 1) % 4], [cx, cy] = p[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 1e-9) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return sign !== 0;
}
function centerDist(a, b) {
  const c = q => [q.reduce((s, p) => s + p[0], 0) / 4, q.reduce((s, p) => s + p[1], 0) / 4];
  const [ax, ay] = c(a), [bx, by] = c(b);
  return Math.hypot(ax - bx, ay - by);
}
