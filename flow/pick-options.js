// "Snap → 3 picks": the shade options Dana (the AI) can pick from, plus validation and a no-AI fallback.
// Shared by the /snap/ page and the detect-window Worker's /picks route (the Worker bundles this file),
// so the model can only ever pick something we actually sell, at the price the site shows.
import { CATALOG } from '../try-your-window/catalog-lite.js';
import { fromPrice } from './pricing.js';

const WOVEN = new Set(['Grasscloth', 'Natural Jute', 'Reed', 'Bamboo', 'Lattice', 'Textured Linen']);
export const TYPE_LABEL = { roller: 'Roller', roman: 'Roman', woven: 'Woven', zebra: 'Zebra' };
export const LIGHT_LABEL = {
  blackout: 'Blackout', filtering: 'Light filtering', sheer: 'Sheer', screen: 'Solar screen',
  'see-through': 'See-through weave', adjustable: 'Adjustable bands',
};

function lightOf(type, f) {
  if (type === 'woven') return 'see-through';
  if (type === 'zebra') return 'adjustable';
  if (type === 'roller') return f.light || (f.block >= 0.95 ? 'blackout' : 'filtering');
  return f.block >= 0.95 ? 'blackout' : f.family === 'Sheer Voile' ? 'sheer' : 'filtering';
}

// Every pickable option: { id: "type|Family|Color", type, family, color, hex, swatch, light, price, block, screen }
export const OPTIONS = (() => {
  const out = [];
  const add = (type, f) => {
    for (const c of f.colors) {
      out.push({
        id: `${type}|${f.family}|${c.name}`, type, family: f.family, color: c.name, hex: c.hex, swatch: c.swatch || '',
        light: lightOf(type, f), block: f.block, screen: !!f.screen,
        price: type === 'woven' ? fromPrice('roman', f.family) : fromPrice(type, f.family),
      });
    }
  };
  for (const f of CATALOG.roller || []) add('roller', f);
  for (const f of CATALOG.zebra || []) add('zebra', f);
  for (const f of CATALOG.roman || []) add(WOVEN.has(f.family) ? 'woven' : 'roman', f);
  return out;
})();
const norm = id => String(id || '').split('|').map(x => x.trim().replace(/\s+/g, ' ').toLowerCase()).join('|');
const BY_ID = new Map(OPTIONS.map(o => [norm(o.id), o]));
// Lenient: ignores spacing and case, and accepts a woven family filed under "roman" (or the other way round).
export function optionById(id) {
  const key = norm(id), hit = BY_ID.get(key);
  if (hit) return hit;
  const parts = key.split('|');
  // "Family|Color" with no type, or a type that doesn't match: find that family and color under any type.
  const [family, color] = parts.length >= 3 ? parts.slice(-2) : parts;
  if (!family || !color) return null;
  for (const t of ['roller', 'roman', 'woven', 'zebra']) { const o = BY_ID.get(`${t}|${family}|${color}`); if (o) return o; }
  // Family name with the type word in it ("Soft Cotton Roman") or color with extra words.
  const fam = family.replace(/\b(roller|roman|woven|zebra|shade)s?\b/g, '').trim();
  return OPTIONS.find(o => o.family.toLowerCase() === fam && (o.color.toLowerCase() === color || color.includes(o.color.toLowerCase()))) || null;
}

// One line per option for the model prompt.
export const optionLines = () => OPTIONS.map(o => `${o.id} · ${LIGHT_LABEL[o.light]} · ${o.hex} · from $${o.price}`).join('\n');

// Picks used when there is no AI answer: a calm light-filtering roller, a blackout roller, a woven.
const FALLBACK = [
  { id: 'roller|Flax|Cream', reason: 'Soft daylight and privacy. The easy, clean choice.' },
  { id: 'roller|Linen Fleck|Cream', reason: 'Full blackout for sleeping in, in a soft linen look.' },
  { id: 'woven|Natural Jute|Warm Oat', reason: 'Natural texture that warms up the whole window.' },
];
function fallbackOption(i) {
  const want = optionById(FALLBACK[i].id);
  if (want) return want;
  // Catalog changed: take the first option of the right kind.
  const kind = [o => o.type === 'roller' && o.light === 'filtering', o => o.light === 'blackout', o => o.type === 'woven'][i];
  return OPTIONS.find(kind) || OPTIONS[i];
}

const ROOMS = ['bedroom', 'nursery', 'living room', 'kitchen', 'bathroom', 'home office', 'dining room', 'other'];
// Doors and very wide openings: Romans and wovens stack deep at the top and hang heavy, so they block a door
// and can't be made that wide. Only rollers-style shades (roller, zebra) go there, split side by side past 96".
export const OPENINGS = ['window', 'door', 'wide'];
const DOOR_OK = new Set(['roller', 'zebra']);
const DOOR_FALLBACK = [
  { id: 'roller|Flax|Cream', reason: 'A slim roller clears the door and rolls up out of the way.' },
  { id: 'roller|Linen Fleck|Cream', reason: 'Blackout roller for full darkness, split into panels.' },
  { id: 'zebra|Twin Light|White', reason: 'Zebra lets you tilt light in without raising the shade.' },
];
const cleanReason = s => String(s || '').replace(/\s+/g, ' ').replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 110);

// Model answer (any shape) -> { room, picks: [{...option, reason}] } with exactly 3 different families.
// `fallback` is true when any slot had to be filled without the model.
export function normalizePicks(answer) {
  const a = answer && typeof answer === 'object' ? answer : {};
  const picks = [], seen = new Set();
  const opening = OPENINGS.includes(String(a.opening || '').toLowerCase()) ? String(a.opening).toLowerCase() : 'window';
  const doorish = opening !== 'window';
  for (const p of Array.isArray(a.picks) ? a.picks : []) {
    const o = optionById(p && p.id);
    if (!o || (doorish && !DOOR_OK.has(o.type))) continue;
    const fam = `${o.type}|${o.family}`;
    if (seen.has(fam)) continue;
    seen.add(fam);
    picks.push({ ...o, reason: cleanReason(p.reason) || 'A good fit for this window.' });
    if (picks.length === 3) break;
  }
  let fallback = false;
  for (let i = 0; doorish && picks.length < 3 && i < DOOR_FALLBACK.length; i++) {
    const o = optionById(DOOR_FALLBACK[i].id);
    if (!o || seen.has(`${o.type}|${o.family}`)) continue;
    seen.add(`${o.type}|${o.family}`); fallback = true;
    picks.push({ ...o, reason: DOOR_FALLBACK[i].reason });
  }
  for (let i = 0; !doorish && picks.length < 3 && i < FALLBACK.length * 2; i++) {
    const o = fallbackOption(i % FALLBACK.length), fam = `${o.type}|${o.family}`;
    if (seen.has(fam)) continue;
    seen.add(fam); fallback = true;
    picks.push({ ...o, reason: FALLBACK[i % FALLBACK.length].reason });
  }
  const room = ROOMS.includes(String(a.room || '').toLowerCase()) ? String(a.room).toLowerCase() : '';
  const note = doorish ? (cleanReason(a.note) || (opening === 'door'
    ? 'This looks like a door, so these are rollers that clear it. Send Dana the width and she\'ll confirm the fit.'
    : 'This opening is wide, so it would be 2–3 rollers side by side. Send Dana the width to confirm.')) : '';
  return { room, picks, fallback, opening, note };
}
export const fallbackPicks = () => normalizePicks({});
