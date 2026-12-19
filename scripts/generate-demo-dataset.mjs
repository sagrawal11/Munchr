// Generate the illustrative sample dataset that powers the public /demo page.
//
//   node scripts/generate-demo-dataset.mjs
//
// Writes lib/demo/sampleDemandData.js — a synthetic, clearly-labeled set of
// analytics_events that demonstrates what Munchr's demand intelligence looks like.
//
// IMPORTANT: this is NOT real measured analytics and is NEVER inserted into the
// production analytics_events table. It exists only so the /demo page can render a
// realistic-feeling dashboard for outreach. It is deterministic (seeded PRNG) so
// re-running produces the same fixture.
//
// Event rows match the analytics_events schema (supabase/migrations/...initial_schema.sql)
// and the event-type allowlist in app/api/track/route.js.

import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { computeDemandReport, emergingDemand, DEMAND_SLICES } from '../lib/demandReport.js';
import { alternativesFor } from '../lib/alternatives.js';
import { productId } from '../lib/matcher.js';
import { vendingMachines } from '../src/data/vendingMachines.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUT_DIR = join(ROOT, 'lib', 'demo');
const OUT_FILE = join(OUT_DIR, 'sampleDemandData.js');

// Scale multiplier — the demo shows what a fully-deployed fleet looks like, so we blow the
// base volumes up to convey magnitude. Override on the CLI: `node scripts/...mjs 50`.
const SCALE = Math.max(1, Number(process.argv[2]) || 100);

// The demo uses the real report's defaults (REPORT_DEFAULTS: $2 at 15% conversion), never its own
// assumptions, so /demo and /operator can't disagree about what a missed search is worth (B10).

// ---- Deterministic PRNG (mulberry32) ----
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(0x4d554e43); // "MUNC"

const rand = () => rng();
const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const pad = n => String(n).padStart(2, '0');

// Weighted pick: items is [{...,w}], optional multiplier fn(item) -> number
function pickWeighted(items, multFn) {
  let total = 0;
  const weights = items.map(it => {
    const w = it.w * (multFn ? multFn(it) : 1);
    total += w;
    return w;
  });
  let r = rand() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

// ---- Eastern-time offset (so the hour-of-day histogram reads correctly for an
//      Eastern viewer). US DST: 2nd Sun Mar → 1st Sun Nov. ----
const dst = [
  [Date.UTC(2025, 2, 9), Date.UTC(2025, 10, 2)],
  [Date.UTC(2026, 2, 8), Date.UTC(2026, 10, 1)],
];
function easternOffset(Y, M, D) {
  const t = Date.UTC(Y, M - 1, D);
  const isDST = dst.some(([s, e]) => t >= s && t < e);
  return isDST ? '-04:00' : '-05:00';
}

// ---- Academic-calendar segments (intensity-weighted). Spring is weighted a bit
//      heavier — that's the window the outreach story leans on. ----
const SEGMENTS = [
  { start: '2025-08-25', end: '2025-10-05', w: 1.0, finals: false },
  { start: '2025-10-06', end: '2025-10-24', w: 1.4, finals: false }, // fall midterms
  { start: '2025-10-25', end: '2025-11-21', w: 1.0, finals: false },
  { start: '2025-11-22', end: '2025-11-30', w: 0.2, finals: false }, // thanksgiving
  { start: '2025-12-01', end: '2025-12-13', w: 2.0, finals: true },  // fall finals
  { start: '2026-01-08', end: '2026-02-15', w: 1.2, finals: false }, // spring ramp
  { start: '2026-02-16', end: '2026-03-06', w: 1.5, finals: false }, // spring midterms
  { start: '2026-03-07', end: '2026-03-15', w: 0.2, finals: false }, // spring break
  { start: '2026-03-16', end: '2026-04-15', w: 1.4, finals: false },
  { start: '2026-04-16', end: '2026-05-01', w: 2.3, finals: true },  // spring finals
];
const dayMs = 86400000;
function segmentDays(seg) {
  const s = new Date(seg.start + 'T00:00:00Z').getTime();
  const e = new Date(seg.end + 'T00:00:00Z').getTime();
  return Math.round((e - s) / dayMs);
}

// Pick a calendar date + hour. Returns {Y,M,D,hour,min,month0,iso}.
function sampleTimestamp() {
  const seg = pickWeighted(SEGMENTS);
  const offsetDays = randInt(0, segmentDays(seg));
  const d = new Date(new Date(seg.start + 'T00:00:00Z').getTime() + offsetDays * dayMs);
  const Y = d.getUTCFullYear();
  const M = d.getUTCMonth() + 1;
  const D = d.getUTCDate();
  let hour;
  // Demand skews afternoon/evening; finals weeks pull a chunk into late-night.
  if (seg.finals && rand() < 0.35) {
    hour = [22, 23, 0, 1, 2][randInt(0, 4)];
  } else {
    hour = pickWeighted(HOUR_WEIGHTS).h;
  }
  const min = randInt(0, 59);
  const iso = `${Y}-${pad(M)}-${pad(D)}T${pad(hour)}:${pad(min)}:00${easternOffset(Y, M, D)}`;
  return { month0: d.getUTCMonth(), iso };
}

// Hour-of-day weights (0–23): low overnight, climb through the day, evening peak.
const HOUR_WEIGHTS = [
  0.4, 0.3, 0.2, 0.1, 0.1, 0.2, 0.5, 1.0, 1.6, 1.8, 2.0, 2.4,
  2.6, 2.3, 2.2, 2.4, 2.6, 2.8, 3.0, 2.8, 2.4, 1.8, 1.2, 0.7,
].map((w, h) => ({ h, w }));

// ---- Seasonal product-mix profiles (multiplier by 0-indexed month) ----
// Energy demand climbs at midterms and spikes hard at finals (Dec, late Apr/May).
const ENERGY = { 7: 0.7, 8: 0.9, 9: 1.4, 10: 1.0, 11: 1.9, 0: 0.8, 1: 1.0, 2: 1.4, 3: 1.6, 4: 2.0 };
// Sports/hydration drinks rise through the spring.
const SPORTS = { 7: 1.0, 8: 1.1, 9: 0.9, 10: 0.8, 11: 0.7, 0: 0.7, 1: 0.9, 2: 1.3, 3: 1.6, 4: 1.7 };
// Everyday snacks: roughly flat.
const FLAT = { 7: 0.85, 8: 1.0, 9: 1.0, 10: 1.0, 11: 1.0, 0: 0.9, 1: 1.0, 2: 1.0, 3: 1.0, 4: 1.0 };

// ---- Search intents ----
// type 'found'  → fires search_performed (product is stocked somewhere)
// type 'unmet'  → fires no_results_returned (genuinely off-catalog; verified absent
//                 from src/data/vendingMachines.js so machinesStocking resolves to 0)
const INTENTS = [
  // Energy (stocked)
  { q: 'Celsius', w: 14, type: 'found', season: ENERGY },
  { q: 'Monster', w: 5, type: 'found', season: ENERGY },
  // Sports / hydration (stocked)
  { q: 'Gatorade', w: 10, type: 'found', season: SPORTS },
  { q: 'Powerade', w: 6, type: 'found', season: SPORTS },
  { q: 'Body Armor', w: 4, type: 'found', season: SPORTS },
  // Everyday (stocked)
  { q: 'Doritos', w: 12, type: 'found', season: FLAT },
  { q: 'Water', w: 9, type: 'found', season: FLAT },
  { q: 'Coca Cola', w: 8, type: 'found', season: FLAT },
  { q: 'Cheez It', w: 7, type: 'found', season: FLAT },
  { q: 'Snickers', w: 6, type: 'found', season: FLAT },
  { q: 'Starbucks', w: 5, type: 'found', season: ENERGY }, // cold-brew demand tracks finals
  { q: 'Pop Tarts', w: 4, type: 'found', season: FLAT },
  { q: 'Goldfish', w: 3, type: 'found', season: FLAT },
  { q: 'Gushers', w: 3, type: 'found', season: FLAT },
  // Popular everyday extras (stocked, widely available)
  { q: 'Pringles', w: 4, type: 'found', season: FLAT },
  { q: 'Sour Patch Kids', w: 3, type: 'found', season: FLAT },
  // Thinly stocked (stocked in only ~2 machines → drives "wider placement" recs)
  { q: 'Bubly', w: 6, type: 'found', season: FLAT },
  { q: 'Sunkist', w: 5, type: 'found', season: FLAT },
  // Unmet (off-catalog) — the headline "wanted but couldn't find" list
  { q: 'Prime', w: 6, type: 'unmet', season: ENERGY },
  { q: 'Alani', w: 5, type: 'unmet', season: ENERGY },
  { q: 'Red Bull', w: 4, type: 'unmet', season: ENERGY },
  { q: 'Takis', w: 4, type: 'unmet', season: FLAT },
  { q: 'Liquid Death', w: 3, type: 'unmet', season: SPORTS },
  { q: 'Muscle Milk', w: 2, type: 'unmet', season: SPORTS },
  { q: 'Kombucha', w: 2, type: 'unmet', season: FLAT },
];

// ---- Buildings (study-heavy weighting) + campus ----
const BUILDINGS = [
  { b: 'Perkins Library', w: 14, campus: 'west' },
  { b: 'Levine Science Research Center', w: 12, campus: 'west' },
  { b: 'Bryan Center', w: 10, campus: 'west' },
  { b: 'Broadhead Center', w: 9, campus: 'west' },
  { b: 'Physics Building', w: 7, campus: 'west' },
  { b: 'Nello L. Teer Building', w: 6, campus: 'west' },
  { b: 'Social Sciences Building', w: 5, campus: 'west' },
  { b: 'Wilson Recreation Center', w: 5, campus: 'west' },
  { b: 'Few Quad', w: 5, campus: 'west' },
  { b: 'Allen Building', w: 3, campus: 'west' },
  { b: 'Bell Tower Residence Hall', w: 6, campus: 'east' },
  { b: 'Randolph Residence Hall', w: 6, campus: 'east' },
  { b: 'Bassett Residence Hall', w: 4, campus: 'east' },
  { b: 'Trinity Residence Hall', w: 4, campus: 'east' },
  { b: 'Brodie Recreation Center', w: 4, campus: 'east' },
  { b: 'Gilbert Addoms Residence Hall', w: 3, campus: 'east' },
  { b: 'West Duke Building', w: 3, campus: 'east' },
  { b: 'Southgate Residence Hall', w: 3, campus: 'east' },
  { b: 'Blackwell Residence Hall', w: 3, campus: 'east' },
];

// ---- Session pool (deterministic pseudo-UUIDs) ----
function makeUuid() {
  const hex = '0123456789abcdef';
  let s = '';
  for (let i = 0; i < 32; i++) {
    if (i === 8 || i === 12 || i === 16 || i === 20) s += '-';
    s += hex[Math.floor(rand() * 16)];
  }
  return s;
}
// ~1 unique session per ~8 searches, scaled up.
const SESSION_COUNT = Math.max(30, Math.round((220 * SCALE) / 8));
const SESSIONS = Array.from({ length: SESSION_COUNT }, makeUuid);
const pickSession = () => SESSIONS[randInt(0, SESSIONS.length - 1)];
const pickDevice = () => (rand() < 0.8 ? 'mobile' : 'desktop');

// ---- Generate ----
const TARGETS = { search: 220 * SCALE, machine: 80 * SCALE, directions: 28 * SCALE, app: 30 * SCALE, request: 12 * SCALE };

// What people explicitly request (via the on-machine QR) — skews to trendy off-catalog items.
const REQUEST_ITEMS = [
  { q: 'Prime', w: 8 }, { q: 'Alani', w: 7 }, { q: 'Takis', w: 5 }, { q: 'Red Bull', w: 4 },
  { q: 'Liquid Death', w: 3 }, { q: 'Muscle Milk', w: 3 }, { q: 'Celsius', w: 4 },
  { q: 'Gatorade', w: 3 }, { q: 'Kombucha', w: 2 }, { q: 'Bubly', w: 2 },
];
const events = [];
const found = [];  // successful searches, for linking views and directions (event contract v2)
const misses = []; // zero-result searches, for linking requests

for (let i = 0; i < TARGETS.search; i++) {
  const { month0, iso } = sampleTimestamp();
  const intent = pickWeighted(INTENTS, it => it.season[month0] ?? 1);
  const base = {
    schema_version: 2,
    search_id: makeUuid(),
    session_id: pickSession(),
    query: intent.q,
    normalized_query: intent.q.toLowerCase(),
    product_id: null,
    machine_id: null,
    building_id: null,
    campus: rand() < 0.6 ? 'west' : 'east',
    result_count: null,
    device_type: pickDevice(),
    timestamp: iso,
  };
  if (intent.type === 'unmet') {
    const e = { ...base, event_type: 'no_results_returned', result_count: 0 };
    events.push(e);
    misses.push(e);
  } else {
    const loc = pickWeighted(BUILDINGS);
    // About a third pick where they are; their search records whether anything usable was within 250 m.
    const placed = rand() < 0.33 ? (() => {
      const r = rand();
      return { origin_building: pickWeighted(BUILDINGS).b, local_gap: r < 0.68 ? 'none' : r < 0.86 ? 'distance' : r < 0.93 ? 'stockout' : 'access' };
    })() : {};
    const e = {
      ...base,
      ...placed,
      event_type: 'search_performed',
      result_count: randInt(1, 6),
      building_id: loc.b,
      campus: loc.campus,
    };
    events.push(e);
    found.push(e);
  }
}

// Most views and directions follow a search and carry its id; the rest are map taps with no search behind them.
function followUp(eventType) {
  const s = rand() < 0.85 ? found[randInt(0, found.length - 1)] : null;
  const loc = s ? { b: s.building_id, campus: s.campus } : pickWeighted(BUILDINGS);
  return {
    event_type: eventType,
    schema_version: 2,
    search_id: s ? s.search_id : null,
    session_id: s ? s.session_id : pickSession(),
    query: null,
    normalized_query: null,
    product_id: null,
    machine_id: `demo-${randInt(1, 37)}`,
    building_id: loc.b,
    campus: loc.campus,
    result_count: null,
    device_type: pickDevice(),
    timestamp: s ? s.timestamp : sampleTimestamp().iso,
  };
}

for (let i = 0; i < TARGETS.machine; i++) events.push(followUp('machine_clicked'));
for (let i = 0; i < TARGETS.directions; i++) {
  const d = followUp('directions_clicked');
  // What the result said before the trip: mostly fresh sightings, some older ones, a few reported sold out.
  const s = rand();
  if (d.search_id) d.shown_state = s < 0.6 ? 'available' : s < 0.9 ? 'previously_seen' : 'sold_out';
  events.push(d);
  // Back from the trip, the tab asks "Did you find it?"; some answer (found, sold out, not carried, couldn't get in).
  if (!d.search_id) continue;
  const prompt = { ...d, event_type: 'outcome_prompt_shown' };
  events.push(prompt);
  if (rand() < 0.4) {
    const r = rand();
    const outcome = d.shown_state === 'sold_out'
      ? (r < 0.25 ? 'found' : r < 0.9 ? 'sold_out' : 'cant_get_in')
      : (r < 0.72 ? 'found' : r < 0.86 ? 'sold_out' : r < 0.92 ? 'not_carried' : 'cant_get_in');
    events.push({ ...prompt, event_type: 'availability_reported', query: outcome });
  }
}

for (let i = 0; i < TARGETS.app; i++) {
  const { iso } = sampleTimestamp();
  events.push({
    event_type: 'app_opened',
    session_id: pickSession(),
    query: rand() < 0.3 ? 'flyer' : 'direct',
    normalized_query: null,
    product_id: null,
    machine_id: null,
    building_id: null,
    campus: null,
    result_count: null,
    device_type: pickDevice(),
    timestamp: iso,
  });
}

for (let i = 0; i < TARGETS.request; i++) {
  // Half the requests follow a miss in the same tab (and ask for what was missed); the rest come straight from a QR.
  const miss = rand() < 0.5 ? misses[randInt(0, misses.length - 1)] : null;
  const { iso } = miss ? { iso: miss.timestamp } : sampleTimestamp();
  const loc = pickWeighted(BUILDINGS);
  const q = miss ? miss.query : pickWeighted(REQUEST_ITEMS).q;
  events.push({
    event_type: 'product_requested',
    schema_version: 2,
    search_id: miss ? miss.search_id : null,
    session_id: miss ? miss.session_id : pickSession(),
    query: q,
    normalized_query: q.toLowerCase(),
    product_id: null,
    machine_id: `demo-${randInt(1, 37)}`,
    building_id: loc.b,
    campus: loc.campus,
    result_count: null,
    device_type: pickDevice(),
    timestamp: iso,
  });
}

// After a miss (H01): about a quarter of tabs search for something stocked a few minutes later (a possible
// substitution), and half of those get directions. Drawn last so the events above keep their sequence.
const STOCKED = INTENTS.filter(it => it.type === 'found');
for (const m of misses) {
  if (rand() >= 0.25) continue;
  const alt = pickWeighted(STOCKED).q;
  const loc = pickWeighted(BUILDINGS);
  const s = {
    ...m, event_type: 'search_performed', search_id: makeUuid(), query: alt, normalized_query: alt.toLowerCase(),
    result_count: randInt(1, 6), building_id: loc.b, campus: loc.campus,
    timestamp: new Date(Date.parse(m.timestamp) + randInt(30, 240) * 1000).toISOString(),
  };
  events.push(s);
  if (rand() < 0.5) events.push({ ...s, event_type: 'directions_clicked', query: null, normalized_query: null, result_count: null, machine_id: `demo-${randInt(1, 37)}` });
}

// Alternatives offered on a miss (H02), from the real offer rules on this catalog (no location, so no distance).
// About a fifth of offers lead to a choice, mostly the first one shown, and half of those to directions.
const altCache = new Map();
for (const m of misses) {
  if (!altCache.has(m.query)) altCache.set(m.query, alternativesFor(m.query, vendingMachines, { now: Date.parse(m.timestamp) }));
  const alts = altCache.get(m.query);
  if (!alts.length) continue;
  const offer = (a, i, event_type, at) => ({
    ...m, event_type, query: a.product, normalized_query: a.product.toLowerCase(), product_id: productId(a.product),
    machine_id: String(a.machine.id), building_id: a.machine.building, result_count: null, result_rank: i + 1,
    timestamp: new Date(Date.parse(m.timestamp) + at * 1000).toISOString(),
  });
  alts.forEach((a, i) => events.push(offer(a, i, 'alternative_shown', 1)));
  if (rand() >= 0.2) continue;
  const r = rand();
  const i = Math.min(alts.length - 1, r < 0.6 ? 0 : r < 0.9 ? 1 : 2);
  const pick = offer(alts[i], i, 'alternative_selected', 20);
  events.push(pick);
  if (rand() < 0.5) events.push({ ...pick, event_type: 'directions_clicked', query: null, normalized_query: null, product_id: null, result_rank: null, timestamp: new Date(Date.parse(pick.timestamp) + 15000).toISOString() });
}

// Distance (H03): searches from a chosen building, and about a quarter of the rest (a shared location), get the
// feet band to the nearest usable result, consistent with their local gap. Searches that led to directions were
// nearer more often, so the rate falls with distance. The chosen machine is sometimes further than the nearest.
const NEAR = ['under_250ft', '250_500ft', '500_1000ft'];
const FAR = ['1000_2000ft', '2000ft_plus'];
const directedSearches = new Set(events.filter(e => e.event_type === 'directions_clicked' && e.search_id).map(e => e.search_id));
const bandOfSearch = new Map();
for (const e of events.filter(x => x.event_type === 'search_performed')) {
  e.eligible_count = e.local_gap === 'stockout' ? 0 : e.result_count;
  if (e.local_gap === 'stockout' || (!e.origin_building && rand() >= 0.25)) continue;
  const directed = directedSearches.has(e.search_id);
  const far = e.local_gap === 'distance' || (!e.local_gap && rand() < (directed ? 0.12 : 0.4));
  const r = rand();
  e.distance_band = far ? FAR[r < (directed ? 0.8 : 0.5) ? 0 : 1] : NEAR[r < (directed ? 0.55 : 0.3) ? 0 : r < (directed ? 0.85 : 0.65) ? 1 : 2];
  bandOfSearch.set(e.search_id, e.distance_band);
}
const BAND_ORDER = [...NEAR, ...FAR];
for (const e of events.filter(x => x.event_type === 'directions_clicked' && bandOfSearch.has(x.search_id))) {
  const i = BAND_ORDER.indexOf(bandOfSearch.get(e.search_id));
  e.distance_band = BAND_ORDER[Math.min(BAND_ORDER.length - 1, i + (rand() < 0.3 ? 1 : 0))];
}

// Chronological order, like a real event stream.
events.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));

// ---- Aggregate into the demand report at generation time ----
// We ship the small, precomputed report (NOT the raw events) so the /demo bundle stays tiny
// regardless of SCALE.
const searches = events.filter(e => e.event_type === 'search_performed');
const noResults = events.filter(e => e.event_type === 'no_results_returned');
const sessions = new Set(events.map(e => e.session_id)).size;
const report = computeDemandReport(events, vendingMachines);
// O02 through the same layer: the dataset's last 30 days against the 30 before, for each slice. No exam periods:
// the demo mustn't claim real campus dates.
const end = Date.parse(events.at(-1).timestamp) + 1;
report.emerging = Object.fromEntries(Object.keys(DEMAND_SLICES)
  .map(k => [k, emergingDemand(events, vendingMachines, { days: 30, now: end, slice: k })]));

const meta = {
  academicYear: '2025–26',
  label: 'Aug 2025 – May 2026',
  scale: SCALE,
  totalEvents: events.length,
  searchEvents: searches.length + noResults.length,
  uniqueSessions: sessions,
  note: 'Illustrative at-scale sample — synthetic, not real measured analytics.',
};

console.log('── Demo dataset ──');
console.log(`scale:            ${SCALE}x`);
console.log(`total events:     ${events.length.toLocaleString()}`);
console.log(`searches:         ${(searches.length + noResults.length).toLocaleString()} (found ${searches.length.toLocaleString()}, unmet ${noResults.length.toLocaleString()})`);
console.log(`unique sessions:  ${sessions.toLocaleString()}`);
console.log(`direct requests:  ${report.headline.totalRequests.toLocaleString()}`);
console.log(`est demand lost:  $${report.headline.estimatedLostRevenue.toLocaleString()}`);

const body =
  `// AUTO-GENERATED by scripts/generate-demo-dataset.mjs — do not edit by hand.\n` +
  `//\n` +
  `// Illustrative, at-scale sample for the public /demo page. This is SYNTHETIC and is NOT\n` +
  `// real measured analytics, and it is never written to the production database. It exists\n` +
  `// only to demonstrate what Munchr's demand intelligence looks like at a deployed-fleet scale.\n` +
  `// We store the precomputed report (not raw events) to keep the bundle small.\n` +
  `// Regenerate with: node scripts/generate-demo-dataset.mjs [scale]\n\n` +
  `export const sampleMeta = ${JSON.stringify(meta, null, 2)};\n\n` +
  `export const sampleReport = ${JSON.stringify(report, null, 2)};\n`;

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_FILE, body);
console.log(`\n✓ wrote ${OUT_FILE}`);
