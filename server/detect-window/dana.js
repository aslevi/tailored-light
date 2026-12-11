// Dana by text: a texting designer that asks a few questions, looks at the customer's window photo, and recommends
// 3 shades from our catalog, with a link that shows them on the customer's own window (/snap/?t=...).
//
// Channels: Sendblue (iMessage/SMS, no carrier registration) now; Twilio later (same brain, different adapter).
// Rule book: a Google Doc (GUIDE_URL, "anyone with the link can view"), re-read about once a minute.
// Memory: Cloudflare KV (DANA_KV): one record per phone number, plus customer photos.
//
// Routes (all under /dana/):
//   POST /dana/sendblue?k=DANA_KEY   Sendblue "receive" webhook. Replies 200 right away; Dana answers in the background.
//   POST /dana/test?k=DANA_KEY       {from, text, image_url?} -> Dana's reply as JSON, nothing sent (for testing).
//   GET  /dana/admin?k=DANA_KEY      Every conversation; pause Dana, or text as yourself.
//   POST /dana/admin?k=DANA_KEY      Admin actions (pause, resume, send, clear).
//   GET  /dana/view?t=TOKEN          Photo + window corners + picks for the /snap/ page (CORS: ALLOWED_ORIGINS).
//   GET  /dana/img/ID?t=TOKEN        A stored customer photo.
//
// Env: OPENROUTER_API_KEY, DANA_KEY, SENDBLUE_API_KEY_ID, SENDBLUE_API_SECRET (secrets); IMAGES (Cloudflare Images binding);
//      SENDBLUE_NUMBER, GUIDE_URL, SITE_URL, DANA_MODEL (vars); DANA_KV (KV binding).
import { optionLines, normalizePicks, optionById, TYPE_LABEL } from '../../flow/pick-options.js';
import { runSelftest, loadReport, reportText } from './selftest.js';
import { quote, money, ESTIMATE_NOTE, PRICE_HOLD_NOTE, liningAvailable } from '../../flow/pricing.js';
import { sameRoomServer } from './imgcheck.js';

const DEFAULT_DANA_MODEL = 'anthropic/claude-sonnet-5.5,anthropic/claude-haiku-5.5,google/gemma-4-26b-a4b-it';
const MAX_HISTORY = 40;            // messages kept per thread
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;   // after conversion
const MAX_RAW_BYTES = 20 * 1024 * 1024;    // Cloudflare Images input limit
const MODEL_TIMEOUT_MS = 45000;
const GUIDE_TTL_MS = 60000;
const TEST_DAILY_CAP = 300;
const VISION_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

// The fixed part of Dana's instructions: how to answer. Everything about *what* to say lives in the rule book.
const CORE = `You are texting with a customer as Dana. Follow the RULE BOOK below; it is written by the business owner and wins over your own habits.
Reply as one text message: plain text, no markdown, no bullet characters, no links unless the rule book gives them. Keep it short.
You may only recommend shades from the FABRIC LIST (use the exact id). When you recommend, recommend exactly 3 and put them in "picks". In "reply", talk like an expert: name the shade types and why each suits this room (light, privacy, how the room is used, what's already in it). Don't list color names; the link shows the colors. When they've sent a photo, pictures of the 3 picks on their own window are texted automatically right after your reply, each captioned with your label and the shade name, so you can say something like "Here's how they'd look on your window" but never write a URL yourself. Make the 3 picks genuinely different and use at least 2 shade types (roller, Roman, woven, zebra). If they need it dark, all 3 should be able to go dark: e.g. a blackout roller, a Roman (mention the room-darkening lining), a woven (mention the blackout liner). Put your best fit first. Give each pick a short "label" (2-3 words) that says why it's there, like "Best fit", "Softer look", "Natural texture", "Budget pick".
Write like texting: short. Separate thoughts with a blank line; each one becomes its own text bubble. At most 3 bubbles, each under 25 words; cut words rather than going over. Ask at most one question per message.
Only recommend once you know the room and the customer's main goal, and you have seen a photo (or they said they can't send one). Before that, ask one or two short questions per text.
Use "notes" to remember what you've learned (only fields you know).
Set "handoff": true when the rule book says to hand off to a person.
Exact prices: never guess or do the math yourself. When the customer has given a window size (width x height in inches) and an exact price would help, fill "price_check" with the shades and sizes and leave "reply" short; you will get the exact prices back and then write the real reply. Lining (Roman only) and liner ("filter" or "dark", woven only) are optional. If they ask the price of a type without naming a fabric, price a typical fabric of that type for their size and say prices are the same across fabrics of that type.
Eyeballing size: when you get a photo, estimate the opening's width and height in inches from things of known size in the picture (interior doors are about 80" tall and 30-36" wide, ceilings 8-9 feet, outlets about 12-16" off the floor, kitchen counters 36" high, standard windows often 24-36" wide). Save it as notes.size_est like "about 70 x 60 (guess from photo)". Use it to judge door or wide openings and to give a rough price early: put it in "price_check" with "estimate": true and say "about" or "roughly" with the price. Never present a guess as exact. Before swatches or an order, ask for tape-measured width and height (inside the frame). If their numbers are far from your estimate (more than about a third off), politely ask them to double-check the measurement. If the photo gives you nothing to judge scale by, just ask for the size.
Doors and wide openings: if the photo shows a sliding glass door, patio door or French door, set notes.opening to "door"; a window wider than about 8 feet is "wide"; otherwise "window". For a door or wide opening recommend ONLY roller or zebra shades (Romans and wovens stack deep at the top, hang heavy and get in the way of the door). Say they mount above the frame so the door clears, and that past 96 inches it is 2 or 3 shades side by side. Ask for the width before promising a fit. Over 120 inches tall, or needing more than 3 shades, set "handoff": true.
For a customer with several windows or rooms, keep track of them in notes.rooms (e.g. "primary bedroom 2 windows; dining room 1 window").
Respond with JSON only, no prose around it:
{"reply":"...","picks":null or [{"id":"<exact id>","label":"<2-3 words>","reason":"<short reason>"}],"price_check":null or [{"id":"<exact id>","width":36,"height":60,"lining":false,"liner":"","estimate":false}],"handoff":false,"notes":{"name":"","room":"","rooms":"","goal":"","light":"","style":"","paint":"","windows":"","opening":"","size_est":"","sizes":"","other":""}}`;

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const html = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rid = (n = 16) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => b.toString(16).padStart(2, '0')).join(''); };
const keyOk = (url, env) => env.DANA_KEY && url.searchParams.get('k') === env.DANA_KEY;

export function isDanaPath(path) { return path === '/dana' || path.startsWith('/dana/'); }

export async function handleDana(request, env, ctx, helpers) {
  const url = new URL(request.url), path = url.pathname.replace(/\/+$/, '');
  if (!env.DANA_KV) return json(500, { error: 'DANA_KV not bound' });

  // Rendered pick pictures for texts (Sendblue needs a public URL ending in a file extension).
  if (path.startsWith('/dana/media/')) {
    const id = path.split('/').pop().replace(/\.jpg$/, '');
    const img = /^[a-f0-9]{20,}$/.test(id) && await env.DANA_KV.get('media:' + id, 'arrayBuffer');
    if (!img) return json(404, { error: 'not_found' });
    return new Response(img, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' } });
  }

  // Public reads for the /snap/ page (token-protected, CORS for our site).
  if (path === '/dana/view' || path.startsWith('/dana/img/')) {
    const origins = (env.ALLOWED_ORIGINS || 'https://helloshade.co').split(',').map(s => s.trim());
    const origin = request.headers.get('Origin') || '';
    const cors = origins.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : { 'Vary': 'Origin' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
    const t = url.searchParams.get('t') || '';
    const view = t && await env.DANA_KV.get('view:' + t, 'json');
    if (!view) return json(404, { error: 'not_found' }, cors);
    if (path === '/dana/view') {
      return json(200, { image: `${url.origin}/dana/img/${view.photo}?t=${encodeURIComponent(t)}`, corners: view.corners || null, picks: view.picks, room: view.room || '', name: view.name || '' }, cors);
    }
    if (path.split('/').pop() !== view.photo) return json(404, { error: 'not_found' }, cors);
    const img = await env.DANA_KV.getWithMetadata('img:' + view.photo, 'arrayBuffer');
    if (!img.value) return json(404, { error: 'not_found' }, cors);
    return new Response(img.value, { headers: { 'Content-Type': (img.metadata && img.metadata.type) || 'image/jpeg', 'Cache-Control': 'private, max-age=3600', ...cors } });
  }

  // Test door: lets the team (and Claude) run scripted conversations from helloshade.co without the admin key.
  // Only fake "test:" numbers, never sends a text, capped per day. GET /dana/try?from=test:x shows the thread.
  if (path === '/dana/try') {
    const origins = (env.ALLOWED_ORIGINS || 'https://helloshade.co').split(',').map(s => s.trim());
    const origin = request.headers.get('Origin') || '';
    const cors = origins.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : null;
    if (request.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: { ...(cors || {}), 'Access-Control-Allow-Methods': 'GET,POST', 'Access-Control-Allow-Headers': 'Content-Type' } });
    if (!cors) return json(403, { error: 'origin_not_allowed' });
    if (request.method === 'GET') {
      const from = url.searchParams.get('from') || '';
      if (!from.startsWith('test:')) return json(400, { error: 'test numbers only' }, cors);
      return json(200, await loadThread(env, from), cors);
    }
    const b = await request.json().catch(() => ({}));
    const from = String(b.from || '');
    if (!from.startsWith('test:')) return json(400, { error: 'test numbers only' }, cors);
    const day = 'trycount:' + new Date().toISOString().slice(0, 10);
    const n = Number(await env.DANA_KV.get(day) || 0);
    if (n >= TEST_DAILY_CAP) return json(429, { error: 'daily_test_cap' }, cors);
    await env.DANA_KV.put(day, String(n + 1), { expirationTtl: 3 * 86400 });
    if (b.reset) { await env.DANA_KV.delete('thread:' + from); return json(200, { reset: true }, cors); }
    if (b.followup) return json(200, await followUp(env, await loadThread(env, from), true), cors);
    return json(200, await onMessage(env, helpers, { from, text: b.text || '', imageUrl: b.image_url || '', channel: 'test', origin: url.origin }), cors);
  }

  // Robot-customer self-test report (synthetic conversations only, no customer data).
  if (path === '/dana/selftest/report') {
    const r = await loadReport(env, url.searchParams.get('date') || '');
    if (url.searchParams.get('format') === 'json') return json(200, r || {});
    return new Response(reportText(r), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  }

  if (!keyOk(url, env)) return json(403, { error: 'forbidden' });

  // Run a robot customer now: /dana/selftest/run?k=KEY&ids=slider-door (or no ids for the next in rotation). Results land in the report.
  if (path === '/dana/selftest/run') {
    // One conversation per request: each uses ~20 outbound requests and Cloudflare caps them per request.
    const ids = (url.searchParams.get('ids') || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 1);
    const count = 1;
    // Runs while the request stays open (background work after a response is cut off after ~30s).
    const results = await runSelftest(env, { onMessage, loadThread, getGuide, helpers, origin: url.origin }, { ids, count, batch: Math.floor(Math.random() * 7) });
    return json(200, { results, report: `${url.origin}/dana/selftest/report` });
  }

  if (path === '/dana/sendblue' && request.method === 'POST') {
    let m = {};
    try { m = await request.json(); } catch { return json(200, { ok: true, ignored: 'bad_json' }); }
    if (m.is_outbound || (m.group_id && m.group_id !== '') || !m.number) return json(200, { ok: true, ignored: true });
    // Sendblue may retry a webhook; don't answer the same message twice.
    if (m.message_handle) {
      const seen = await env.DANA_KV.get('seen:' + m.message_handle);
      if (seen) return json(200, { ok: true, duplicate: true });
      await env.DANA_KV.put('seen:' + m.message_handle, '1', { expirationTtl: 86400 });
    }
    ctx.waitUntil(onMessage(env, helpers, { from: m.number, text: m.content || '', imageUrl: m.media_url || '', channel: 'sendblue', origin: url.origin }));
    return json(200, { ok: true });
  }

  if (path === '/dana/test' && request.method === 'POST') {
    const b = await request.json().catch(() => ({}));
    if (!b.from) return json(400, { error: 'from required' });
    const out = await onMessage(env, helpers, { from: String(b.from), text: b.text || '', imageUrl: b.image_url || '', channel: 'test', origin: url.origin });
    return json(200, out);
  }

  if (path === '/dana/admin') {
    if (request.method === 'POST') {
      const f = await request.formData();
      const num = String(f.get('num') || ''), act = String(f.get('act') || '');
      const th = await loadThread(env, num);
      if (act === 'pause') th.paused = true;
      if (act === 'resume') th.paused = false;
      if (act === 'clear') { await env.DANA_KV.delete('thread:' + num); return Response.redirect(`${url.origin}/dana/admin?k=${encodeURIComponent(env.DANA_KEY)}`, 303); }
      if (act === 'send') {
        const text = String(f.get('text') || '').trim();
        if (text) { await sendText(env, th.channel || 'sendblue', num, text); th.msgs.push({ role: 'arieh', text, ts: Date.now() }); th.paused = true; }
      }
      await saveThread(env, th);
      return Response.redirect(`${url.origin}/dana/admin?k=${encodeURIComponent(env.DANA_KEY)}&num=${encodeURIComponent(num)}`, 303);
    }
    return html(await adminPage(env, url));
  }
  return json(404, { error: 'not_found' });
}

/* ---------------- one incoming message ---------------- */
// Replies go out as soon as they're ready (Zev: instant), as short separate bubbles.
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function onMessage(env, helpers, { from, text, imageUrl, channel, origin, noPics = false }) {
  const t0 = Date.now();
  if (channel !== 'test') typing(env, channel, from);
  const th = await loadThread(env, from);
  th.channel = channel === 'test' ? (th.channel || 'test') : channel;
  const said = String(text || '').trim();

  if (/^(stop|unsubscribe|cancel|end|quit)$/i.test(said)) {
    th.stopped = true; th.msgs.push({ role: 'user', text: said, ts: Date.now() });
    const bye = "You're unsubscribed. Text START anytime.";
    th.msgs.push({ role: 'dana', text: bye, ts: Date.now() });
    await saveThread(env, th); await sendText(env, channel, from, bye);
    return { reply: bye, stopped: true };
  }
  if (/^start$/i.test(said)) th.stopped = false;
  if (th.stopped) { await saveThread(env, th); return { ignored: 'stopped' }; }

  const msg = { role: 'user', text: said, ts: Date.now() };
  th.followups = 0;
  if (imageUrl) {
    const photo = await storePhoto(env, helpers, imageUrl).catch(e => ({ error: String(e && e.message || e) }));
    if (photo && photo.id) { msg.img = photo.id; th.photo = photo; }
    else msg.imgError = (photo && photo.error) || 'failed';
  }
  th.msgs.push(msg);
  if (th.msgs.length > MAX_HISTORY) th.msgs = th.msgs.slice(-MAX_HISTORY);

  if (th.paused) { await saveThread(env, th); return { paused: true }; }

  const ans = await askDana(env, th);
  let reply = stripFiller((ans && ans.reply) || "Sorry, I missed that. Mind sending it again?");
  if (breaksTextRules(reply)) reply = stripFiller(await tighten(env, reply));
  if (ans && ans.notes) th.notes = mergeNotes(th.notes, ans.notes);
  let link = '', renderJob = null;
  if (ans && Array.isArray(ans.picks) && ans.picks.length) {
    const n = normalizePicks({ room: th.notes.room, picks: ans.picks, opening: th.notes.opening });
    const labels = new Map(ans.picks.map(p => [String(optionById(p && p.id)?.id || ''), String((p && p.label) || '').slice(0, 30)]));
    n.picks.forEach((p, i) => { p.label = labels.get(p.id) || SLOT_WORDS[i]; });
    th.picks = n.picks.map(p => ({ id: p.id, reason: p.reason, label: p.label }));
    if (th.photo && th.photo.id && !noPics) {
      // Keep a 3D-studio link on file (Dana can share it if they ask to see more), but don't send it by default.
      const token = rid(12);
      await env.DANA_KV.put('view:' + token, JSON.stringify({ photo: th.photo.id, corners: th.photo.corners || null, picks: th.picks, room: th.notes.room || '', name: th.notes.name || '', from }), { expirationTtl: 60 * 86400 });
      link = `${(env.SITE_URL || 'https://helloshade.co').replace(/\/+$/, '')}/snap/?t=${token}`;
      th.studioLink = link;
      renderJob = renderPicks(env, helpers, th.photo, n.picks, origin);
    }
  }
  if (ans && ans.handoff) th.flagged = Date.now();
  th.msgs.push({ role: 'dana', text: reply, ts: Date.now(), model: ans && ans._model, picks: link ? th.picks : undefined });
  await saveThread(env, th);
  await sendBubbles(env, channel, from, reply);
  // Pictures of the 3 picks on their room, in the thread (no link out). Takes a few seconds; the text goes first.
  if (renderJob) {
    typing(env, channel, from);
    const pics = await renderJob;
    for (const p of pics) if (p.url) await sendText(env, channel, from, p.caption, p.url);
    th.msgs.push({ role: 'dana', text: pics.filter(p => p.url).map(p => p.caption).join('\n') || '[pictures failed]', ts: Date.now(), pics: pics.map(p => p.url || null) });
    await saveThread(env, th);
  }
  return { reply, picks: th.picks && link ? th.picks : null, link, pictures: th.msgs[th.msgs.length - 1].pics || null, handoff: !!(ans && ans.handoff), notes: th.notes, model: ans && ans._model, tries: ans && ans._tries };
}

function mergeNotes(old, add) {
  const out = { ...(old || {}) };
  for (const [k, v] of Object.entries(add || {})) if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 200);
  return out;
}

/* ---------------- photo ---------------- */
async function storePhoto(env, helpers, imageUrl) {
  const r = await fetch(imageUrl);
  if (!r.ok) throw new Error('fetch ' + r.status);
  let type = (r.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  let buf = await r.arrayBuffer();
  if (buf.byteLength > MAX_RAW_BYTES) throw new Error('too_large');
  // iPhone photos arrive as HEIC, which the AI models can't read. Cloudflare Images (IMAGES binding) converts any
  // photo to a JPEG at most 1600 px wide, which also keeps storage and AI costs down.
  if (env.IMAGES) {
    try {
      const out = await env.IMAGES.input(new Blob([buf]).stream())
        .transform({ width: 1600, height: 1600, fit: 'scale-down' })
        .output({ format: 'image/jpeg', quality: 85 });
      buf = await out.response().arrayBuffer();
      type = 'image/jpeg';
    } catch (e) {
      console.log('image convert failed', String(e && e.message || e));
    }
  }
  if (buf.byteLength > MAX_IMAGE_BYTES) throw new Error('too_large');
  const b = new Uint8Array(buf);
  // Trust the bytes over the header.
  if (b[0] === 0xff && b[1] === 0xd8) type = 'image/jpeg';
  else if (b[0] === 0x89 && b[1] === 0x50) type = 'image/png';
  else if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) type = 'image/webp';
  else if (String.fromCharCode(...b.slice(4, 12)).includes('ftyphei') || String.fromCharCode(...b.slice(4, 12)).includes('ftypmif')) type = 'image/heic';
  if (!VISION_TYPES.has(type)) throw new Error('unsupported_type:' + type);
  const id = rid(10);
  await env.DANA_KV.put('img:' + id, buf, { metadata: { type }, expirationTtl: 90 * 86400 });
  const dataUrl = `data:${type};base64,${helpers.toBase64(b)}`;
  let corners = null;
  try { const d = await helpers.detect(dataUrl, env, false); if (d.windows && d.windows[0]) corners = d.windows[0].corners; } catch {}
  return { id, type, corners };
}

async function photoDataUrl(env, id) {
  const img = await env.DANA_KV.getWithMetadata('img:' + id, 'arrayBuffer');
  if (!img.value) return null;
  const b = new Uint8Array(img.value);
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return `data:${(img.metadata && img.metadata.type) || 'image/jpeg'};base64,${btoa(s)}`;
}

/* ---------------- rule book ---------------- */
let guideCache = { text: '', at: 0 };
export async function getGuide(env) {
  if (guideCache.text && Date.now() - guideCache.at < GUIDE_TTL_MS) return guideCache.text;
  if (env.GUIDE_URL) {
    try {
      const r = await fetch(env.GUIDE_URL, { redirect: 'follow' });
      const t = r.ok ? (await r.text()).replace(/^﻿/, '').trim() : '';
      // A sign-in page means the doc isn't shared by link yet.
      if (t && !/<html/i.test(t.slice(0, 200))) {
        guideCache = { text: t, at: Date.now() };
        await env.DANA_KV.put('guide:last', t);
        return t;
      }
    } catch {}
  }
  const last = await env.DANA_KV.get('guide:last');
  if (last) { guideCache = { text: last, at: Date.now() }; return last; }
  return 'You are Dana, a friendly designer at Hello Shade (custom window shades). Be warm, short and helpful.';
}

/* ---------------- the model ---------------- */
async function askDana(env, th, extra = '') {
  const guide = await getGuide(env);
  const notes = Object.entries(th.notes || {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('; ') || 'nothing yet';
  const lastPicks = (th.picks || []).map(p => { const o = optionById(p.id); return o ? `${o.family} ${TYPE_LABEL[o.type]} in ${o.color}` : p.id; }).join(', ');
  const system = `${CORE}\n\n=== RULE BOOK ===\n${guide}\n\n=== FABRIC LIST (id · light · color hex · from price) ===\n${optionLines()}\n\n=== NOW ===\n${nowET()} (New York time)\n\n=== WHAT YOU KNOW ABOUT THIS CUSTOMER ===\n${notes}${lastPicks ? `\nYou already recommended: ${lastPicks}` : ''}${th.photo ? '\nThey have sent a window photo (the latest one is attached to the conversation).' : '\nNo photo yet.'}${extra ? `\n\n${extra}` : ''}`;

  // Conversation: user / assistant turns (Arieh's manual texts count as Dana's side).
  const msgs = [];
  const latestImg = [...th.msgs].reverse().find(m => m.img);
  const imgUrl = latestImg ? await photoDataUrl(env, latestImg.img) : null;
  for (const m of th.msgs) {
    const role = m.role === 'user' ? 'user' : 'assistant';
    let text = m.text || '';
    if (m.role === 'user' && m.imgError) text = `${text}\n[The customer sent a photo we couldn't open (${m.imgError}). Ask them to send it again as a screenshot.]`.trim();
    if (m.role === 'user' && m.img && m === latestImg && imgUrl) {
      msgs.push({ role, content: [{ type: 'image_url', image_url: { url: imgUrl } }, { type: 'text', text: text || '[photo of their window]' }] });
    } else {
      if (m.role === 'user' && m.img) text = `${text} [earlier photo]`.trim();
      if (!text) continue;
      msgs.push({ role, content: role === 'assistant' ? JSON.stringify({ reply: text }) : text });
    }
  }
  // Models need the conversation to start with the customer and alternate; merge neighbours from the same side.
  const merged = [];
  for (const m of msgs) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role && typeof last.content === 'string' && typeof m.content === 'string') last.content += '\n' + m.content;
    else merged.push(m);
  }
  while (merged.length && merged[0].role !== 'user') merged.shift();

  const first = await callModel(env, system, merged);
  if (first && Array.isArray(first.price_check) && first.price_check.length) {
    const lines = priceLines(first.price_check);
    if (lines) {
      const second = await callModel(env, `${system}\n\n=== EXACT PRICES (from our price table; quote these exactly, don't recompute) ===\n${lines}\nNow write your reply to the customer with these prices. Set "price_check" to null.`, merged);
      if (second && second.reply) return { ...second, price_check: null, _priced: lines };
    }
  }
  return first;
}

// Exact prices for the shades and sizes Dana asked about, one line each.
export function priceLines(checks) {
  const out = [];
  let guessed = false;
  for (let c of checks.slice(0, 12)) {
    const o = optionById(c && c.id);
    if (c && c.estimate) guessed = true;
    const w = Number(c && c.width), h = Number(c && c.height);
    if (!o || !(w > 0) || !(h > 0)) continue;
    const style = o.type === 'woven' ? 'roman' : o.type;
    // Lining only exists on some Roman fabrics; Blackout Linen is already blackout.
    if (c.lining && !liningAvailable(style, o.family)) { c = { ...c, lining: false }; out.push(`(Note: ${o.family} ${TYPE_LABEL[o.type]} can't take a room-darkening lining${o.light === 'blackout' ? ' because it is already blackout' : ''}; offer Raw Linen, Soft Cotton or Ticking Stripe Romans if they want a lined Roman.)`); }
    // Wider than our widest single shade: split into equal side-by-side shades.
    if (w > 96 && h <= 120) {
      const k = Math.ceil(w / 96), each = Math.floor((w / k) * 8) / 8;
      const qe = quote({ style, family: o.family, width: each, height: h, lining: !!c.lining, liner: o.type === 'woven' ? (c.liner || '') : '' });
      if (qe && qe.price) { out.push(`${o.family} ${TYPE_LABEL[o.type]} in ${o.color}, ${w}" x ${h}" opening = ${k} shades of ${each}" x ${h}" side by side: ${money(qe.price)} each, ${money(qe.price * k)} total${o.type === 'zebra' ? ' (estimate)' : ''}. A person confirms the split before ordering.`); continue; }
    }
    const q = quote({ style, family: o.family, width: w, height: h, lining: !!c.lining, liner: o.type === 'woven' ? (c.liner || '') : '' });
    const name = `${o.family} ${TYPE_LABEL[o.type]} in ${o.color}, ${w}" x ${h}"${c.lining && o.type === 'roman' ? ', room-darkening lining' : ''}${o.type === 'woven' && c.liner ? `, ${c.liner === 'dark' ? 'blackout' : 'light-filtering'} liner` : ''}`;
    out.push(q && q.price ? `${name}: ${money(q.price)}${q.estimate || o.type === 'zebra' ? ' (estimate; ' + ESTIMATE_NOTE + ')' : ''}` : `${name}: outside our instant sizes (12-96" wide, 12-120" high), a person quotes it: hand off`);
  }
  if (guessed && out.length) out.unshift('(These sizes are YOUR GUESS from the photo: say "about" or "roughly" with each price, and ask for tape-measured width and height before swatches or an order.)');
  return out.length ? out.join('\n') + `\n(${PRICE_HOLD_NOTE})` : '';
}

async function callModel(env, system, merged) {
  const models = (env.DANA_MODEL || DEFAULT_DANA_MODEL).split(',').map(s => s.trim()).filter(Boolean);
  const tries = [];
  for (const model of models) {
    const gemma = model.startsWith('google/gemma'), gemini = model.startsWith('google/') && !gemma;
    // Sonnet/Opus 5.5 require reasoning; keep it light so replies stay fast. Haiku runs without it.
    const thinks = /claude-(sonnet|opus)/.test(model);
    const body = { model, temperature: thinks ? 1 : 0.6, max_tokens: thinks ? 2500 : 900, messages: [{ role: 'system', content: system }, ...merged] };
    if (!gemma) body.reasoning = gemini ? { effort: 'minimal' } : thinks ? { effort: 'low' } : { enabled: false };
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), MODEL_TIMEOUT_MS);
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Authorization': 'Bearer ' + env.OPENROUTER_API_KEY, 'Content-Type': 'application/json', 'HTTP-Referer': 'https://helloshade.co', 'X-Title': 'Hello Shade Dana' },
        body: JSON.stringify(body),
      });
      if (!r.ok) { tries.push({ model, status: r.status, err: (await r.text()).slice(0, 300) }); continue; }
      const j = await r.json();
      const text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
      // Junk that looks like markup or tool calls is never sent to a customer: try the next model.
      if (/<\/?[a-z][\w:-]*[\s>]|<invoke|antml/i.test(text) && !parseObj(text)) { tries.push({ model, junk: text.slice(0, 120) }); continue; }
      const parsed = parseObj(text);
      if (parsed && typeof parsed.reply === 'string' && /<invoke|<\/?[a-z][\w:-]*>/i.test(parsed.reply)) { tries.push({ model, junk: parsed.reply.slice(0, 120) }); continue; }
      if (parsed && (parsed.skip === true || (Array.isArray(parsed.price_check) && parsed.price_check.length) || (typeof parsed.reply === 'string' && parsed.reply.trim()))) {
        if (typeof parsed.reply === 'string') parsed.reply = parsed.reply.replace(/https?:\/\/\S+/g, '').replace(/\*\*/g, '').trim();
        return { ...parsed, _model: model, _tries: tries };
      }
      // Plain text answer: use it as the reply.
      if (text.trim() && !/[{}`]/.test(text)) return { reply: text.trim().slice(0, 600), _model: model, _tries: tries };
      tries.push({ model, bad: text.slice(0, 300) });
    } catch (e) {
      tries.push({ model, error: e && e.name === 'AbortError' ? 'timeout' : String(e) });
    } finally { clearTimeout(timer); }
  }
  return { reply: "Sorry, give me just a moment and I'll get right back to you.", handoff: true, _model: null, _tries: tries };
}
function parseObj(text) {
  const t = String(text || ''), a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

/* ---------------- sending ---------------- */
// The "..." bubble (iMessage only, best effort).
function typing(env, channel, to) {
  if (channel !== 'sendblue' || !env.SENDBLUE_NUMBER) return;
  fetch('https://api.sendblue.com/api/send-typing-indicator', {
    method: 'POST',
    headers: { 'sb-api-key-id': env.SENDBLUE_API_KEY_ID, 'sb-api-secret-key': env.SENDBLUE_API_SECRET, 'Content-Type': 'application/json' },
    body: JSON.stringify({ number: to, from_number: env.SENDBLUE_NUMBER }),
  }).catch(() => {});
}
// A reply with blank lines goes out as separate short texts, like a person typing.
// Texting rules the model sometimes breaks, enforced here: no filler openers; at most 3 bubbles,
// each under ~30 words, one question. Over the limits, a fast model rewrites it once (facts kept).
const FILLER = /^(great|good|awesome|excellent) question[!.,]*\s*|^(love (that|it|this)|totally|absolutely|happy to help|of course|sure thing|oh,? nice|perfect)[!.,]*\s+/i;
export function stripFiller(text) {
  return splitBubbles(text).map(b => { const t = b.replace(FILLER, ''); return t ? t[0].toUpperCase() + t.slice(1) : b; }).join('\n\n');
}
export function breaksTextRules(text) {
  const parts = String(text || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  const words = b => b.split(/\s+/).filter(Boolean).length;
  return parts.length > 3 || parts.some(b => words(b) > 32) || (String(text).match(/\?/g) || []).length > 1;
}
async function tighten(env, text) {
  try {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + env.OPENROUTER_API_KEY, 'Content-Type': 'application/json', 'HTTP-Referer': 'https://helloshade.co', 'X-Title': 'Hello Shade Dana' },
      body: JSON.stringify({ model: 'anthropic/claude-haiku-5.5', temperature: 0.3, max_tokens: 400, reasoning: { enabled: false }, messages: [
        { role: 'system', content: 'Rewrite this text message from a shade designer so it has at most 3 short paragraphs separated by a blank line, each under 25 words, and at most ONE question (keep the most important one, at the end). Keep every price, size, product name and promise exactly as written; drop filler and repetition. Same language as the original. Return only the rewritten message.' },
        { role: 'user', content: text }] }),
    });
    if (!r.ok) return text;
    const out = String((await r.json()).choices?.[0]?.message?.content || '').trim();
    return out && out.length < text.length * 1.2 && !/<\/?[a-z]/i.test(out) ? out : text;
  } catch { return text; }
}

export function splitBubbles(text) {
  const parts = String(text || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  if (parts.length <= 3) return parts;
  return [...parts.slice(0, 2), parts.slice(2).join('\n\n')];
}
async function sendBubbles(env, channel, to, text) {
  const parts = splitBubbles(text);
  for (let i = 0; i < parts.length; i++) {
    if (i) { typing(env, channel, to); await sleep(Math.min(2500, 600 + parts[i].length * 15)); }
    await sendText(env, channel, to, parts[i]);
  }
}
async function sendText(env, channel, to, text, mediaUrl) {
  if (channel === 'test') return { skipped: 'test' };
  if (channel === 'sendblue') {
    const r = await fetch('https://api.sendblue.com/api/send-message', {
      method: 'POST',
      headers: { 'sb-api-key-id': env.SENDBLUE_API_KEY_ID, 'sb-api-secret-key': env.SENDBLUE_API_SECRET, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: to, ...(text ? { content: text } : {}), ...(mediaUrl ? { media_url: mediaUrl } : {}), ...(env.SENDBLUE_NUMBER ? { from_number: env.SENDBLUE_NUMBER } : {}) }),
    });
    if (!r.ok) console.log('sendblue send failed', r.status, (await r.text()).slice(0, 300));
    return { status: r.status };
  }
  return { skipped: 'unknown_channel' };
}

/* ---------------- storage ---------------- */
export async function loadThread(env, num) {
  const t = await env.DANA_KV.get('thread:' + num, 'json');
  return t || { num, msgs: [], notes: {}, created: Date.now() };
}
async function saveThread(env, th) {
  th.updated = Date.now();
  await env.DANA_KV.put('thread:' + th.num, JSON.stringify(th), th.num.startsWith('test:st-') ? { expirationTtl: 7 * 86400 } : undefined);
  if (th.num.startsWith('test:st-')) return; // robot-customer threads stay out of the inbox
  const idx = (await env.DANA_KV.get('threads', 'json')) || {};
  const last = th.msgs[th.msgs.length - 1];
  idx[th.num] = { updated: th.updated, last: last ? `${last.role === 'user' ? '' : last.role === 'arieh' ? 'You: ' : 'Dana: '}${(last.text || (last.img ? '[photo]' : '')).slice(0, 90)}` : '', paused: !!th.paused, flagged: th.flagged || 0, name: (th.notes && th.notes.name) || '' };
  await env.DANA_KV.put('threads', JSON.stringify(idx));
}

/* ---------------- admin page ---------------- */
async function adminPage(env, url) {
  const k = encodeURIComponent(env.DANA_KEY), num = url.searchParams.get('num');
  const idx = (await env.DANA_KV.get('threads', 'json')) || {};
  const rows = Object.entries(idx).sort((a, b) => b[1].updated - a[1].updated);
  const when = ts => new Date(ts).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const list = rows.map(([n, r]) => `<a class="row${n === num ? ' on' : ''}" href="?k=${k}&num=${encodeURIComponent(n)}"><b>${esc(r.name || n)}</b>${r.flagged ? ' <span class="tag">needs you</span>' : ''}${r.paused ? ' <span class="tag p">paused</span>' : ''}<small>${esc(when(r.updated))}</small><span>${esc(r.last)}</span></a>`).join('') || '<p class="muted">No conversations yet.</p>';
  let thread = '<p class="muted">Pick a conversation.</p>';
  if (num) {
    const th = await loadThread(env, num);
    const notes = Object.entries(th.notes || {}).filter(([, v]) => v).map(([a, b]) => `<li><b>${esc(a)}</b>: ${esc(b)}</li>`).join('');
    const bubbles = th.msgs.map(m => `<div class="b ${m.role}"><div>${m.img ? `<img src="/dana/img/${esc(m.img)}?t=admin&k=${k}" alt="photo">` : ''}${esc(m.text).replace(/\n/g, '<br>')}${m.imgError ? `<em>photo failed: ${esc(m.imgError)}</em>` : ''}</div><small>${m.role === 'user' ? 'Customer' : m.role === 'arieh' ? 'You' : 'Dana'} · ${esc(when(m.ts))}${m.model ? ' · ' + esc(m.model) : ''}</small></div>`).join('');
    thread = `<h2>${esc(th.notes && th.notes.name || num)} <small>${esc(num)}</small></h2>
      ${notes ? `<ul class="notes">${notes}</ul>` : ''}
      <div class="msgs">${bubbles}</div>
      <form method="post" class="send"><input type="hidden" name="num" value="${esc(num)}"><input type="hidden" name="act" value="send">
        <textarea name="text" rows="2" placeholder="Text the customer as yourself (pauses Dana)"></textarea><button>Send</button></form>
      <form method="post" class="acts"><input type="hidden" name="num" value="${esc(num)}">
        ${th.paused ? '<button name="act" value="resume">Let Dana answer again</button>' : '<button name="act" value="pause">Pause Dana (I\'ll take it)</button>'}
        <button name="act" value="clear" class="ghost" onclick="return confirm('Delete this conversation?')">Delete conversation</button></form>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Dana inbox</title>
<style>body{margin:0;font:15px/1.45 system-ui,-apple-system,sans-serif;background:#FBF6F0;color:#4A3530}.wrap{display:grid;grid-template-columns:minmax(240px,320px) 1fr;min-height:100vh}@media(max-width:760px){.wrap{grid-template-columns:1fr}}
aside{border-right:1px solid #EAD7CE;background:#FFFDFB;padding:12px}h1{font-size:20px;margin:4px 6px 12px}main{padding:16px;max-width:760px}
.row{display:block;padding:10px;border-radius:10px;color:inherit;text-decoration:none;border-bottom:1px solid #f1e6df}.row.on{background:#F3DCD3}.row small{float:right;color:#7A5F57}.row span{display:block;color:#7A5F57;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tag{background:#A9594A;color:#fff;border-radius:99px;padding:1px 7px;font-size:11.5px}.tag.p{background:#7A5F57}.muted{color:#7A5F57}h2 small{font-size:13px;color:#7A5F57;font-weight:400}
.notes{background:#FFFDFB;border:1px solid #EAD7CE;border-radius:10px;padding:8px 8px 8px 26px;font-size:14px}.msgs{display:flex;flex-direction:column;gap:8px;margin:14px 0}
.b{max-width:80%}.b>div{padding:9px 12px;border-radius:16px;background:#fff;border:1px solid #EAD7CE}.b.user{align-self:flex-start}.b.dana>div,.b.arieh>div{background:#A9594A;color:#fff;border:0}.b.arieh>div{background:#4A3530}.b small{display:block;color:#7A5F57;font-size:12px;margin:2px 6px}.b img{max-width:100%;border-radius:10px;display:block;margin-bottom:6px}.b em{display:block;font-size:12px}
.send{display:flex;gap:8px}.send textarea{flex:1;border:1px solid #EAD7CE;border-radius:12px;padding:8px;font:inherit}button{background:#A9594A;color:#fff;border:0;border-radius:99px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer}button.ghost{background:none;color:#4A3530;box-shadow:inset 0 0 0 1.5px #4A3530}.acts{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}</style></head>
<body><div class="wrap"><aside><h1>Dana inbox</h1>${list}</aside><main>${thread}</main></div></body></html>`;
}

// Admin can view any stored photo with the key (the /dana/img route above is token-only; this handles ?t=admin&k=).
export async function adminImage(request, env) {
  const url = new URL(request.url);
  if (url.searchParams.get('t') !== 'admin' || !keyOk(url, env)) return null;
  const id = url.pathname.split('/').pop();
  const img = await env.DANA_KV.getWithMetadata('img:' + id, 'arrayBuffer');
  if (!img.value) return json(404, { error: 'not_found' });
  return new Response(img.value, { headers: { 'Content-Type': (img.metadata && img.metadata.type) || 'image/jpeg', 'Cache-Control': 'private, max-age=3600' } });
}

/* ---------------- follow-ups ---------------- */
// Customer went quiet after Dana's last text: one nudge after a day, a second two days later, then nothing.
// Runs hourly (Cron Trigger in wrangler.toml). Only 9am-8pm New York time, Monday to Saturday (rule book hours).
const DAY = 86400000;
const FOLLOWUP_NOTE = `=== FOLLOW-UP ===
The customer hasn't replied since your last text. Write ONE short, friendly follow-up text (under 30 words) that refers to their room and the options you showed them, like a designer who remembered. No pressure, no guilt, no "just checking in", don't repeat your last question word for word. Offer one easy next step: which option they liked, swatches of the 3 picks ($10, credited to their order), or help measuring. If the conversation was already finished (they said no, bought elsewhere, said thanks/bye, or a person took over), reply with {"skip":true} instead.`;
const FOLLOWUP_NOTE_2 = FOLLOWUP_NOTE + `\nThis is the last follow-up you will send, so make it easy to come back later ("whenever you're ready").`;

function nowET(d = new Date()) {
  return d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function inTextingHours(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(d).map(x => [x.type, x.value]));
  const h = Number(p.hour) % 24;
  return p.weekday !== 'Sun' && h >= 9 && h < 20;
}
function followUpDue(th, now) {
  if (th.stopped || th.paused || th.flagged) return null;
  const out = th.msgs.filter(m => m.role !== 'user'), inn = th.msgs.filter(m => m.role === 'user');
  if (!out.length || !inn.length) return null;
  const lastOut = out[out.length - 1].ts, lastIn = inn[inn.length - 1].ts;
  if (lastIn > lastOut) return null; // we owe them a reply, not a nudge
  const n = th.followups || 0;
  if (n === 0 && now - lastOut >= DAY) return 1;
  if (n === 1 && now - (th.lastFollowup || lastOut) >= 2 * DAY) return 2;
  return null;
}
async function followUp(env, th, force = false) {
  const which = force ? Math.min(2, (th.followups || 0) + 1) : followUpDue(th, Date.now());
  if (!which) return { skipped: 'not_due' };
  const ans = await askDana(env, th, which === 2 ? FOLLOWUP_NOTE_2 : FOLLOWUP_NOTE);
  th.followups = which; th.lastFollowup = Date.now();
  if (!ans || ans.skip || !ans.reply) { th.followups = 2; await saveThread(env, th); return { skipped: 'finished' }; }
  th.msgs.push({ role: 'dana', text: ans.reply, ts: Date.now(), model: ans._model, followup: which });
  await saveThread(env, th);
  if (th.channel && th.channel !== 'test') await sendText(env, th.channel, th.num, ans.reply);
  return { followup: which, reply: ans.reply };
}
export async function runFollowups(env) {
  if (!env.DANA_KV || !inTextingHours()) return { skipped: 'hours' };
  const idx = (await env.DANA_KV.get('threads', 'json')) || {};
  const now = Date.now(), done = [];
  for (const num of Object.keys(idx)) {
    if (num.startsWith('test:')) continue;
    const th = await loadThread(env, num);
    if (!followUpDue(th, now)) continue;
    done.push({ num, ...(await followUp(env, th)) });
    if (done.length >= 20) break; // stay well inside one run
  }
  return { done };
}

/* ---------------- pictures of the picks ---------------- */
// For each pick: the image model takes the customer's photo plus the fabric swatch, clears the old window treatment
// and loose clutter, and hangs the new shade. Saved as a JPEG in KV and texted as a picture.
const DEFAULT_RENDER_MODEL = 'google/gemini-3.1-flash-image,google/gemini-3.1-flash-lite-image';
const RENDER_TIMEOUT_MS = 22000;
const SLOT_WORDS = ['Best fit', 'Another look', 'Wildcard'];
const TYPE_LOOK = {
  roller: 'a custom roller shade: a flat panel of fabric hanging from a slim cassette at the top of the window frame, with a thin bottom bar',
  roman: 'a custom Roman shade with soft, even horizontal folds that stack at the top',
  woven: 'a custom woven wood shade (natural woven grasses/reeds) with a classic flat fold, made like a Roman shade',
  zebra: 'a custom zebra (dual) shade: alternating horizontal bands of opaque fabric and sheer mesh',
};
function lightLook(o) {
  if (o.light === 'blackout') return 'It is a blackout fabric: no daylight passes through the fabric; light only shows at the edges.';
  if (o.light === 'sheer') return 'It is sheer: the view outside stays softly visible through it.';
  if (o.light === 'screen') return 'It is a solar screen: it cuts glare and you can faintly see the view through it.';
  if (o.type === 'woven') return 'It has no liner, so daylight filters warmly through the gaps in the weave.';
  return 'It is light filtering: daylight glows softly through the fabric, but you cannot see through it.';
}
async function renderPicks(env, helpers, photo, picks, origin) {
  const room = await photoDataUrl(env, photo.id);
  if (!room) return [];
  const original = Uint8Array.from(atob(room.split(',')[1]), c => c.charCodeAt(0));
  const site = (env.SITE_URL || 'https://helloshade.co').replace(/\/+$/, '');
  const jobs = picks.slice(0, 3).map(async (o, i) => {
    const caption = `${o.label || SLOT_WORDS[i] || 'Option ' + (i + 1)}: ${o.family} ${TYPE_LABEL[o.type]}`;
    try {
      const swatch = o.swatch ? `${site}/swatches/${o.swatch}.webp` : null;
      const prompt = `Edit the first photo (a customer's room) so it shows their window with a new shade, as a realistic interior photo.
1. Remove whatever is on the window now (old shades, blinds, curtains, rods), rebuilding the window, trim and wall behind it exactly as they would look. Remove small loose clutter (bottles, papers, cables, clothes).
2. Install ${TYPE_LOOK[o.type] || 'a custom window shade'}, mounted inside the window frame, lowered about two-thirds of the way down so the bottom of the window still shows.
3. The fabric is the one in the second photo${swatch ? '' : ''}: color about ${o.hex}, same texture and pattern, at a realistic scale. ${lightLook(o)}
Keep everything else exactly the same: wall color, the window trim's color and material, the window's shape, panes and grilles, the view outside, floor, furniture, decor, bedding, camera angle and framing. The shade sits inside the existing frame; do not repaint or rebuild the frame. Do not add anything else. Photorealistic, natural daylight, no text.`;
      const content = [{ type: 'image_url', image_url: { url: room } }];
      if (swatch) content.push({ type: 'image_url', image_url: { url: swatch } });
      content.push({ type: 'text', text: prompt });
      // Render, check the room didn't change, one retry; a missing picture beats a wrong one.
      let bytes = null, check = null;
      for (let attempt = 0; attempt < 2 && !bytes; attempt++) {
        const url = await renderImage(env, content);
        if (!url) continue;
        const b = Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0));
        try { check = await sameRoomServer(env, original, b, photo.corners); } catch (e) { check = { ok: true, error: String(e && e.message || e) }; }
        if (check.ok) bytes = b; else console.log('render rejected', JSON.stringify(check));
      }
      if (!bytes) return { caption, url: null, check };
      if (env.IMAGES) {
        try {
          const out = await env.IMAGES.input(new Blob([bytes]).stream()).transform({ width: 1280, height: 1280, fit: 'scale-down' }).output({ format: 'image/jpeg', quality: 82 });
          bytes = new Uint8Array(await out.response().arrayBuffer());
        } catch {}
      }
      const id = rid(12);
      await env.DANA_KV.put('media:' + id, bytes, { expirationTtl: 90 * 86400 });
      return { caption, url: `${origin}/dana/media/${id}.jpg`, check };
    } catch (e) {
      return { caption, url: null, error: String(e && e.message || e) };
    }
  });
  return Promise.all(jobs);
}
async function renderImage(env, content) {
  const models = (env.RENDER_MODEL || DEFAULT_RENDER_MODEL).split(',').map(s => s.trim()).filter(Boolean);
  for (const model of models) {
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), RENDER_TIMEOUT_MS);
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Authorization': 'Bearer ' + env.OPENROUTER_API_KEY, 'Content-Type': 'application/json', 'HTTP-Referer': 'https://helloshade.co', 'X-Title': 'Hello Shade picks render' },
        body: JSON.stringify({ model, modalities: ['image', 'text'], messages: [{ role: 'user', content }] }),
      });
      if (!r.ok) { console.log('render', model, r.status, (await r.text()).slice(0, 200)); continue; }
      const j = await r.json();
      const m = j.choices && j.choices[0] && j.choices[0].message;
      const url = m && m.images && m.images[0] && m.images[0].image_url && m.images[0].image_url.url;
      if (url && /^data:image\//.test(url)) return url;
    } catch (e) {
      console.log('render', model, e && e.name);
    } finally { clearTimeout(timer); }
  }
  return null;
}
