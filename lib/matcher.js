// The one product/building matcher (spec §05, S01–S03). Autocomplete, student search, /request,
// inventory previews and report coverage all resolve intent here, against the catalog they are
// handed, so the same catalog + query always yields the same machine set. Pure: no I/O, no clock.

import { matchCategoryTerm, productMatchesCategory } from '../src/data/productCategories.js';

// Bump when resolution rules change; stored with each search so old analytics stay interpretable.
export const MATCHER_VERSION = 'm2-2026-12-13';

// Lowercase, strip accents/apostrophes, "&" → "and", any other punctuation → space.
export function normalizeText(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
const compact = (norm) => norm.replace(/ /g, '');
const tokens = (norm) => (norm ? norm.split(' ') : []);
const slug = (norm) => norm.replace(/ /g, '-');

// Product IDs are slugs of the catalog label. If a label is ever corrected (e.g. "Lays Barbeque"
// → "Lays Barbecue"), pin the old ID here so historical data keeps resolving: { 'lays barbecue': 'lays-barbeque' }.
const PRODUCT_ID_OVERRIDES = {};
export const productId = (name) => { const n = normalizeText(name); return PRODUCT_ID_OVERRIDES[n] || slug(n); };
export const buildingId = (name) => slug(normalizeText(name));

// Curated aliases, keyed by normalized text. Targets use exact catalog labels.
//   product: one SKU · family: discovery across variants (primary listed first) ·
//   ambiguous: ask which one (never guess a flavor) · as: treat exactly like another query.
const ALIASES = {
  'purple doritos': { product: 'Doritos Spicy Sweet Chili' },
  'spicy sweet chili doritos': { product: 'Doritos Spicy Sweet Chili' },
  'sweet chili doritos': { product: 'Doritos Spicy Sweet Chili' },
  'spicy doritos': { ambiguous: ['Doritos Spicy Sweet Chili', 'Doritos Flamin Hot', 'Doritos Flamin Hot Cool Ranch'] },
  'red doritos': { product: 'Doritos Nacho Cheese' },
  'orange doritos': { product: 'Doritos Nacho Cheese' },
  'nacho cheese doritos': { product: 'Doritos Nacho Cheese' },
  'classic doritos': { product: 'Doritos Nacho Cheese' },
  'cheese doritos': { product: 'Doritos Nacho Cheese' },
  'nacho doritos': { product: 'Doritos Nacho Cheese' },
  'blue doritos': { product: 'Doritos Cool Ranch' },
  'cool ranch doritos': { product: 'Doritos Cool Ranch' },
  'ranch doritos': { product: 'Doritos Cool Ranch' },
  'classic lays': { product: 'Lays Classic' },
  'original lays': { product: 'Lays Classic' },
  'regular lays': { product: 'Lays Classic' },
  // The catalog label is spelled "Lays Barbeque"; every barbecue spelling resolves to that SKU.
  'bbq lays': { product: 'Lays Barbeque' },
  'lays bbq': { product: 'Lays Barbeque' },
  'barbecue lays': { product: 'Lays Barbeque' },
  'lays barbecue': { product: 'Lays Barbeque' },
  'barbeque lays': { product: 'Lays Barbeque' },
  'sour cream and onion lays': { product: 'Lays Sour Cream & Onion' },
  'salt and vinegar lays': { product: 'Lays Salt & Vinegar' },
  'salt lays': { product: 'Lays Salt & Vinegar' },
  'regular cheetos': { product: 'Cheetos' },
  'original cheetos': { product: 'Cheetos' },
  // "Hot Cheetos" usually means Flamin' Hot, which no machine lists. Ask rather than guess.
  'hot cheetos': { ambiguous: ['Cheetos Cheddar Jalapeno', 'Cheetos'] },
  'spicy cheetos': { ambiguous: ['Cheetos Cheddar Jalapeno', 'Cheetos'] },
  'flamin hot cheetos': { ambiguous: ['Cheetos Cheddar Jalapeno', 'Cheetos'] },
  // Old misspelling of the jalapeño SKU.
  'cheetos cheddar and jalepeno': { product: 'Cheetos Cheddar Jalapeno' },
  'cheetos cheddar jalepeno': { product: 'Cheetos Cheddar Jalapeno' },
  'cheddar and jalepeno cheetos': { product: 'Cheetos Cheddar Jalapeno' },
  'cheddar jalapeno cheetos': { product: 'Cheetos Cheddar Jalapeno' },
  'jalapeno cheetos': { product: 'Cheetos Cheddar Jalapeno' },
  // Broad "coke" is discovery across the Coca-Cola line; an exact Diet Coke never matches Coke Zero.
  'coke': { family: ['Coca Cola', 'Cherry Coca Cola', 'Diet Coke', 'Coke Zero'] },
  'classic coke': { product: 'Coca Cola' },
  'diet coca cola': { product: 'Diet Coke' },
  'coca cola zero': { product: 'Coke Zero' },
  'coke zero sugar': { product: 'Coke Zero' },
  'mtn dew': { as: 'mountain dew' },
  'dew': { as: 'mountain dew' },
  'doctor pepper': { as: 'dr pepper' },
  'reeses cups': { product: "Reese's Peanut Butter Cups" },
  'peanut butter cups': { product: "Reese's Peanut Butter Cups" },
  'chocolate peanut butter cups': { product: "Reese's Peanut Butter Cups" },
};

const BUILDING_ALIASES = {
  'wu': 'Broadhead Center',
  'west dining hall': 'Broadhead Center',
  'lsrc': 'Levine Science Research Center',
  'levine': 'Levine Science Research Center',
  'bc': 'Bryan Center',
  'bryan': 'Bryan Center',
  'marketplace': 'Eastern Union',
  'east dining hall': 'Eastern Union',
  'biosci': 'Biological Sciences Building',
};

// Words that describe the equipment, not where it is, so "Wu Vending Machine" still finds Wu.
const MACHINE_NAME_STOPWORDS = new Set(['vending', 'machine', 'machines']);

// Index a catalog once (memoized per array, so re-renders don't rebuild it).
const indexCache = new WeakMap();
export function indexCatalog(machines = []) {
  if (indexCache.has(machines)) return indexCache.get(machines);
  const products = new Map();
  const buildings = new Map();
  for (const m of machines) {
    const bn = normalizeText(m.building);
    if (bn && !buildings.has(slug(bn))) buildings.set(slug(bn), { id: slug(bn), name: m.building, norm: bn, tokens: new Set(tokens(bn)) });
    for (const name of m.products || []) {
      const n = normalizeText(name);
      const id = productId(name);
      if (n && !products.has(id)) products.set(id, { id, name, norm: n, compact: compact(n), tokens: new Set(tokens(n)) });
    }
  }
  const idx = { products, buildings, byCompact: new Map([...products.values()].map(p => [p.compact, p])) };
  indexCache.set(machines, idx);
  return idx;
}

const PICK_SOURCES = new Set(['suggestion', 'correction', 'clarification', 'popular']);
// Every intent.type and intent.source the matcher can emit (recorded on search events; S03).
export const INTENT_TYPES = ['product', 'family', 'category', 'building', 'ambiguous', 'unknown', 'empty'];
export const INTENT_SOURCES = ['suggestion', 'correction', 'clarification', 'popular', 'alias', 'exact', 'tokens', 'category', 'substring', 'machine_name'];

const productIntent = (p, source, extra = {}) => ({ type: 'product', productIds: [p.id], primaryProductId: p.id, label: p.name, source, ...extra });

function familyIntent(members, primary, source) {
  return {
    type: 'family',
    productIds: members.map(p => p.id),
    primaryProductId: primary ? primary.id : null,
    ...(primary ? { label: primary.name } : {}), // otherwise the student's own words
    variants: members.filter(p => p !== primary).map(p => p.name),
    source,
  };
}

// Products whose word set contains every query word. One hit = that product; several = a family,
// with the product whose words equal the query (if any) as its primary.
function tokenMatch(qTokens, idx) {
  const hits = [...idx.products.values()].filter(p => qTokens.every(t => p.tokens.has(t)));
  if (hits.length === 0) return null;
  if (hits.length === 1) return productIntent(hits[0], 'exact');
  const primary = hits.find(p => p.tokens.size === qTokens.length) || null;
  hits.sort((a, b) => (a === primary ? -1 : b === primary ? 1 : a.name.localeCompare(b.name)));
  return familyIntent(hits, primary, 'tokens');
}

function buildingMatch(q, qTokens, machines, idx) {
  const alias = BUILDING_ALIASES[q];
  if (alias && idx.buildings.has(buildingId(alias))) return { buildingIds: [buildingId(alias)], machineIds: [], source: 'alias' };
  const exact = idx.buildings.get(slug(q));
  if (exact) return { buildingIds: [exact.id], machineIds: [], source: 'exact' };
  const byTokens = [...idx.buildings.values()].filter(b => qTokens.every(t => b.tokens.has(t))).map(b => b.id);
  if (byTokens.length) return { buildingIds: byTokens, machineIds: [], source: 'tokens' };
  const machineIds = machines
    .filter(m => { const mt = tokens(normalizeText(m.name)).filter(t => !MACHINE_NAME_STOPWORDS.has(t)); return qTokens.every(t => mt.includes(t)); })
    .map(m => m.id);
  if (machineIds.length) return { buildingIds: [], machineIds, source: 'machine_name' };
  const bySub = [...idx.buildings.values()].filter(b => b.norm.includes(q)).map(b => b.id);
  if (bySub.length) return { buildingIds: bySub, machineIds: [], source: 'substring' };
  return null;
}

// Optimal string alignment distance (insert/delete/substitute/adjacent swap).
export function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// Possible spelling corrections, never applied automatically: the student confirms one.
function corrections(q, idx) {
  if (q.length < 4) return [];
  const max = q.length <= 5 ? 1 : 2;
  const pool = [
    ...[...idx.products.values()].map(p => ({ type: 'product', id: p.id, value: p.name, norm: p.norm })),
    ...[...idx.buildings.values()].map(b => ({ type: 'building', id: b.id, value: b.name, norm: b.norm })),
  ];
  return pool
    .filter(c => Math.abs(c.norm.length - q.length) <= max)
    .map(c => ({ ...c, d: editDistance(q, c.norm) }))
    .filter(c => c.d <= max)
    .sort((a, b) => a.d - b.d || a.value.localeCompare(b.value))
    .slice(0, 3)
    .map(({ type, id, value }) => ({ type, id, value }));
}

/**
 * Resolve what a student meant.
 * @param {string} query  raw text
 * @param {Array} machines  the catalog currently in use (live or fallback)
 * @param {{ pick?: { type: 'product'|'building', id: string } }} [opts]  an explicit suggestion tap wins
 * @returns intent: { type: product|family|category|building|ambiguous|unknown|empty, ..., matcherVersion }
 */
export function resolveIntent(query, machines = [], opts = {}) {
  const raw = String(query ?? '');
  const base = { query: raw, normalized: normalizeText(raw), matcherVersion: MATCHER_VERSION };
  const idx = indexCatalog(machines);
  const out = (intent) => ({ ...base, productIds: [], buildingIds: [], machineIds: [], label: raw.trim(), ...intent });

  const pick = opts.pick;
  // pick.via records how the student chose: an autocomplete suggestion, an accepted "Did you mean"
  // correction, a clarification of an ambiguous query (S02: log the accepted correction), or a tap on the start
  // screen's "Popular right now" list.
  const picked = PICK_SOURCES.has(pick?.via) ? pick.via : 'suggestion';
  if (pick?.type === 'product' && idx.products.has(pick.id)) return out(productIntent(idx.products.get(pick.id), picked));
  if (pick?.type === 'building' && idx.buildings.has(pick.id)) return out({ type: 'building', buildingIds: [pick.id], label: idx.buildings.get(pick.id).name, source: picked });
  // A stale pick (item since removed from the catalog) falls through to plain text resolution.

  let q = base.normalized;
  if (!q) return out({ type: 'empty' });
  let aliasedFrom = null;
  if (ALIASES[q]?.as) { aliasedFrom = q; q = ALIASES[q].as; }
  const qTokens = tokens(q);
  const tag = (intent) => out(aliasedFrom ? { ...intent, aliasedFrom } : intent);

  const alias = ALIASES[q];
  if (alias?.product) {
    const p = idx.products.get(productId(alias.product));
    // A product the catalog doesn't carry (any more) is still a specific product request.
    return tag(p ? productIntent(p, 'alias') : { type: 'product', productIds: [productId(alias.product)], primaryProductId: productId(alias.product), label: alias.product, source: 'alias' });
  }
  if (alias?.family) {
    const members = alias.family.map(n => idx.products.get(productId(n))).filter(Boolean);
    if (members.length) return tag(familyIntent(members, members[0], 'alias'));
  }
  if (alias?.ambiguous) {
    const candidates = alias.ambiguous.map(n => idx.products.get(productId(n))).filter(Boolean).map(p => ({ type: 'product', id: p.id, value: p.name }));
    return tag({ type: 'ambiguous', candidates, source: 'alias' });
  }

  const category = matchCategoryTerm(q);
  if (category) {
    const members = [...idx.products.values()].filter(p => productMatchesCategory(p.name, category));
    if (members.length) return tag({ type: 'category', categoryKey: q, productIds: members.map(p => p.id), source: 'category' });
  }

  const tokenHit = tokenMatch(qTokens, idx);
  if (tokenHit) return tag(tokenHit);
  const exactCompact = idx.byCompact.get(compact(q));
  if (exactCompact) return tag(productIntent(exactCompact, 'exact')); // "kit kat" ↔ "KitKat"

  const building = buildingMatch(q, qTokens, machines, idx);
  if (building) {
    const only = building.buildingIds.length === 1 && !building.machineIds.length && idx.buildings.get(building.buildingIds[0]);
    return tag({ type: 'building', ...building, ...(only ? { label: only.name } : {}) });
  }

  // Partial words ("dori", "cheez"): substring over product names, as discovery.
  if (q.length >= 3) {
    const sub = [...idx.products.values()].filter(p => p.norm.includes(q) || p.compact.includes(compact(q)));
    if (sub.length === 1) return tag(productIntent(sub[0], 'substring'));
    if (sub.length > 1) return tag(familyIntent(sub.sort((a, b) => a.name.localeCompare(b.name)), null, 'substring'));
  }

  return tag({ type: 'unknown', corrections: corrections(q, idx) });
}

/**
 * Machines that satisfy an intent, with the matched products on each.
 * `exact` marks machines carrying the primary product (vs. only a variant).
 */
export function machinesFor(intent, machines = []) {
  if (!intent) return [];
  if (intent.type === 'product' || intent.type === 'family' || intent.type === 'category') {
    const want = new Set(intent.productIds || []);
    const results = [];
    for (const m of machines) {
      const products = (m.products || []).filter(name => want.has(productId(name)));
      if (products.length) results.push({ machine: m, products, exact: !intent.primaryProductId || products.some(n => productId(n) === intent.primaryProductId) });
    }
    return results;
  }
  if (intent.type === 'building') {
    const b = new Set(intent.buildingIds || []);
    const ids = new Set((intent.machineIds || []).map(String));
    return machines
      .filter(m => b.has(buildingId(m.building)) || ids.has(String(m.id)))
      .map(m => ({ machine: m, products: m.products || [], exact: true }));
  }
  return [];
}

/** Autocomplete over the given catalog: products first, then buildings. */
export function suggest(term, machines = [], max = 8) {
  const q = normalizeText(term);
  if (q.length < 2) return [];
  const idx = indexCatalog(machines);
  const rank = (norm) => (norm.startsWith(q) ? 0 : 1);
  const products = [...idx.products.values()]
    .filter(p => p.norm.includes(q) || p.compact.includes(compact(q)))
    .sort((a, b) => rank(a.norm) - rank(b.norm) || a.name.localeCompare(b.name))
    .map(p => ({ type: 'product', id: p.id, value: p.name }));
  const aliasTarget = ALIASES[q]?.product && idx.products.get(productId(ALIASES[q].product));
  if (aliasTarget && !products.some(p => p.id === aliasTarget.id)) products.unshift({ type: 'product', id: aliasTarget.id, value: aliasTarget.name, alias: term.trim() });
  const buildings = [...idx.buildings.values()]
    .filter(b => b.norm.includes(q))
    .sort((a, b) => rank(a.norm) - rank(b.norm) || a.name.localeCompare(b.name))
    .map(b => ({ type: 'building', id: b.id, value: b.name }));
  const aliasBuilding = BUILDING_ALIASES[q] && idx.buildings.get(buildingId(BUILDING_ALIASES[q]));
  if (aliasBuilding && !buildings.some(b => b.id === aliasBuilding.id)) buildings.unshift({ type: 'building', id: aliasBuilding.id, value: aliasBuilding.name, alias: term.trim() });
  return [...products, ...buildings].slice(0, max);
}
