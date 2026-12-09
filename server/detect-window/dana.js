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

const DEFAULT_DANA_MODEL = 'anthropic/claude-sonnet-5.5,anthropic/claude-haiku-5.5,google/gemma-4-26b-a4b-it';
const MAX_HISTORY = 40;            // messages kept per thread
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;   // after conversion
const MAX_RAW_BYTES = 20 * 1024 * 1024;    // Cloudflare Images input limit
const MODEL_TIMEOUT_MS = 45000;
const GUIDE_TTL_MS = 60000;
const VISION_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

// The fixed part of Dana's instructions: how to answer. Everything about *what* to say lives in the rule book.
const CORE = `You are texting with a customer as Dana. Follow the RULE BOOK below; it is written by the business owner and wins over your own habits.
Reply as one text message: plain text, no markdown, no bullet characters, no links unless the rule book gives them. Keep it short.
You may only recommend shades from the FABRIC LIST (use the exact id). When you recommend, recommend exactly 3 and put them in "picks". In "reply", talk like an expert: name the shade types and why each suits this room (light, privacy, how the room is used, what's already in it). Don't list color names; the link shows the colors. A link that shows the 3 picks on the customer's window is added automatically after your reply when they have sent a photo, so you can say "I put them on your window so you can see" but never write a URL yourself.
Only recommend once you know the room and the customer's main goal, and you have seen a photo (or they said they can't send one). Before that, ask one or two short questions per text.
Use "notes" to remember what you've learned (only fields you know).
Set "handoff": true when the rule book says to hand off to a person.
Respond with JSON only, no prose around it:
{"reply":"...","picks":null or [{"id":"<exact id>","reason":"<short reason>"}],"handoff":false,"notes":{"name":"","room":"","goal":"","light":"","style":"","paint":"","windows":"","other":""}}`;

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const html = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rid = (n = 16) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => b.toString(16).padStart(2, '0')).join(''); };
const keyOk = (url, env) => env.DANA_KEY && url.searchParams.get('k') === env.DANA_KEY;

export function isDanaPath(path) { return path === '/dana' || path.startsWith('/dana/'); }

export async function handleDana(request, env, ctx, helpers) {
  const url = new URL(request.url), path = url.pathname.replace(/\/+$/, '');
  if (!env.DANA_KV) return json(500, { error: 'DANA_KV not bound' });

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

  if (!keyOk(url, env)) return json(403, { error: 'forbidden' });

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
    ctx.waitUntil(onMessage(env, helpers, { from: m.number, text: m.content || '', imageUrl: m.media_url || '', channel: 'sendblue' }));
    return json(200, { ok: true });
  }

  if (path === '/dana/test' && request.method === 'POST') {
    const b = await request.json().catch(() => ({}));
    if (!b.from) return json(400, { error: 'from required' });
    const out = await onMessage(env, helpers, { from: String(b.from), text: b.text || '', imageUrl: b.image_url || '', channel: 'test' });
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
// Feel like a person: a short pause to "read", the typing bubble, then a reply that takes a little while to "write".
const READ_MS = 1500, MIN_REPLY_MS = 6000, MAX_REPLY_MS = 16000, MS_PER_CHAR = 45, MAX_TOTAL_MS = 25000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function onMessage(env, helpers, { from, text, imageUrl, channel }) {
  const t0 = Date.now();
  if (channel !== 'test') { await sleep(READ_MS); typing(env, channel, from); }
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
  if (imageUrl) {
    const photo = await storePhoto(env, helpers, imageUrl).catch(e => ({ error: String(e && e.message || e) }));
    if (photo && photo.id) { msg.img = photo.id; th.photo = photo; }
    else msg.imgError = (photo && photo.error) || 'failed';
  }
  th.msgs.push(msg);
  if (th.msgs.length > MAX_HISTORY) th.msgs = th.msgs.slice(-MAX_HISTORY);

  if (th.paused) { await saveThread(env, th); return { paused: true }; }

  const ans = await askDana(env, th);
  let reply = (ans && ans.reply) || "Sorry, I missed that. Mind sending it again?";
  if (ans && ans.notes) th.notes = mergeNotes(th.notes, ans.notes);
  let link = '';
  if (ans && Array.isArray(ans.picks) && ans.picks.length) {
    const n = normalizePicks({ room: th.notes.room, picks: ans.picks });
    th.picks = n.picks.map(p => ({ id: p.id, reason: p.reason }));
    if (th.photo && th.photo.id) {
      const token = rid(12);
      await env.DANA_KV.put('view:' + token, JSON.stringify({ photo: th.photo.id, corners: th.photo.corners || null, picks: th.picks, room: th.notes.room || '', name: th.notes.name || '', from }), { expirationTtl: 60 * 86400 });
      link = `${(env.SITE_URL || 'https://helloshade.co').replace(/\/+$/, '')}/snap/?t=${token}`;
    }
  }
  if (ans && ans.handoff) th.flagged = Date.now();
  if (link) reply = `${reply}\n\n${link}`;
  th.msgs.push({ role: 'dana', text: reply, ts: Date.now(), model: ans && ans._model, picks: link ? th.picks : undefined });
  await saveThread(env, th);
  if (channel !== 'test') {
    const want = Math.min(MAX_REPLY_MS, Math.max(MIN_REPLY_MS, reply.length * MS_PER_CHAR));
    const wait = Math.min(want - (Date.now() - t0), MAX_TOTAL_MS - (Date.now() - t0));
    if (wait > 0) { typing(env, channel, from); await sleep(wait); }
  }
  await sendText(env, channel, from, reply);
  return { reply, picks: th.picks && link ? th.picks : null, link, handoff: !!(ans && ans.handoff), notes: th.notes, model: ans && ans._model, tries: ans && ans._tries };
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
async function getGuide(env) {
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
async function askDana(env, th) {
  const guide = await getGuide(env);
  const notes = Object.entries(th.notes || {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('; ') || 'nothing yet';
  const lastPicks = (th.picks || []).map(p => { const o = optionById(p.id); return o ? `${o.family} ${TYPE_LABEL[o.type]} in ${o.color}` : p.id; }).join(', ');
  const system = `${CORE}\n\n=== RULE BOOK ===\n${guide}\n\n=== FABRIC LIST (id · light · color hex · from price) ===\n${optionLines()}\n\n=== WHAT YOU KNOW ABOUT THIS CUSTOMER ===\n${notes}${lastPicks ? `\nYou already recommended: ${lastPicks}` : ''}${th.photo ? '\nThey have sent a window photo (the latest one is attached to the conversation).' : '\nNo photo yet.'}`;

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

  const models = (env.DANA_MODEL || DEFAULT_DANA_MODEL).split(',').map(s => s.trim()).filter(Boolean);
  const tries = [];
  for (const model of models) {
    const gemma = model.startsWith('google/gemma'), gemini = model.startsWith('google/') && !gemma;
    const body = { model, temperature: 0.6, max_tokens: 900, messages: [{ role: 'system', content: system }, ...merged] };
    if (!gemma) body.reasoning = gemini ? { effort: 'minimal' } : { enabled: false };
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
      const parsed = parseObj(text);
      if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
        parsed.reply = parsed.reply.replace(/https?:\/\/\S+/g, '').replace(/\*\*/g, '').trim();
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
async function sendText(env, channel, to, text) {
  if (channel === 'test') return { skipped: 'test' };
  if (channel === 'sendblue') {
    const r = await fetch('https://api.sendblue.com/api/send-message', {
      method: 'POST',
      headers: { 'sb-api-key-id': env.SENDBLUE_API_KEY_ID, 'sb-api-secret-key': env.SENDBLUE_API_SECRET, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: to, content: text, ...(env.SENDBLUE_NUMBER ? { from_number: env.SENDBLUE_NUMBER } : {}) }),
    });
    if (!r.ok) console.log('sendblue send failed', r.status, (await r.text()).slice(0, 300));
    return { status: r.status };
  }
  return { skipped: 'unknown_channel' };
}

/* ---------------- storage ---------------- */
async function loadThread(env, num) {
  const t = await env.DANA_KV.get('thread:' + num, 'json');
  return t || { num, msgs: [], notes: {}, created: Date.now() };
}
async function saveThread(env, th) {
  th.updated = Date.now();
  await env.DANA_KV.put('thread:' + th.num, JSON.stringify(th));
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
