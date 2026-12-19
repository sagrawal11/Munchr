// CSV connector: parse a (possibly messy) operator export into canonical records, one per row, for one import mode
// (D01). Pure and dependency-free. lib/integrations/commit.js turns records into a batch for import_batch().
import { campusTimeToUtc, CAMPUS_TZ } from '../hours.js';

// ---- Field normalizers ----
export function normStr(v) {
  const s = (v ?? '').toString().trim();
  return s.length ? s : undefined;
}

export function normPrice(v) {
  if (v == null || v === '') return undefined;
  const n = parseFloat(String(v).replace(/[^0-9.]/g, '')); // strip $, spaces, etc.
  return Number.isFinite(n) ? n : undefined;
}

export function normNum(v) {
  if (v == null || v === '') return undefined;
  const n = parseInt(String(v).replace(/[^0-9-]/g, ''), 10);
  return Number.isFinite(n) ? n : undefined;
}

// A coordinate keeps its sign: -78.94 is west of Greenwich, not 78.94.
export function normCoord(v) {
  const s = (v ?? '').toString().trim();
  if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return undefined;
  return Number(s);
}

// A timestamp as ISO UTC, or null. One with a zone (Z or ±hh:mm) is exact; one without is read in `tz` (campus time
// by default), as "YYYY-MM-DD[ HH:MM[:SS]]" or "M/D/YYYY[ h:mm[:ss][ AM|PM]]". A date alone is midnight there.
export function parseWhen(v, tz = CAMPUS_TZ) {
  const s = (v ?? '').toString().trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const t = Date.parse(s.replace(' ', 'T'));
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  let y, mo, d, h = 0, mi = 0, sec = 0, ap;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) [, y, mo, d, h = 0, mi = 0, sec = 0] = m;
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i))) {
    [, mo, d, y, h = 0, mi = 0, sec = 0, ap] = m;
  } else return null;
  h = Number(h);
  if (ap) { if (h < 1 || h > 12) return null; h = (h % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0); }
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31 || h > 23 || Number(mi) > 59 || Number(sec) > 59) return null;
  const pad = (n) => String(n).padStart(2, '0');
  const t = campusTimeToUtc(`${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}`, tz);
  return t == null ? null : new Date(t + Number(sec) * 1000).toISOString();
}

const TRUE_WORDS = new Set(['yes', 'y', 'true', '1', 'available', 'in stock', 'instock', 'stocked', 'active']);
const FALSE_WORDS = new Set(['no', 'n', 'false', '0', 'out', 'out of stock', 'sold out', 'soldout', 'unavailable', 'empty', 'inactive']);
// Returns true/false, or undefined when the value doesn't clearly indicate availability.
export function normBool(v) {
  const s = (v ?? '').toString().trim().toLowerCase();
  if (!s) return undefined;
  if (TRUE_WORDS.has(s)) return true;
  if (FALSE_WORDS.has(s)) return false;
  return undefined;
}

// ---- RFC-4180-ish CSV parser (quotes, embedded commas/newlines, "" escapes) ----
export function parseCsv(text) {
  const s = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const records = [];
  let field = '';
  let record = [];
  let inQuotes = false;
  let sawAny = false;

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true; sawAny = true;
    } else if (c === ',') {
      record.push(field); field = ''; sawAny = true;
    } else if (c === '\n') {
      record.push(field); records.push(record); record = []; field = ''; sawAny = false;
    } else {
      field += c; sawAny = true;
    }
  }
  if (sawAny || field.length) { record.push(field); records.push(record); }

  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0].map(h => h.trim());
  const rows = records.slice(1)
    .filter(r => r.some(c => c.trim() !== '')) // drop blank lines
    .map(r => {
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = (r[idx] ?? '').trim(); });
      return obj;
    });
  return { headers, rows };
}

// ---- Import modes (D01) ----
// Each file is one kind of data. Machine fields are shared; the rest depend on the mode. Remaining units come
// only from a count, never from sales.
const MACHINE_FIELDS = [
  { key: 'machineName', label: 'Machine name' },
  { key: 'machineExternalId', label: 'Machine ID / serial' },
  { key: 'building', label: 'Building / location' },
  { key: 'floor', label: 'Floor' },
  { key: 'latitude', label: 'Latitude' },
  { key: 'longitude', label: 'Longitude' },
  { key: 'creditCardOnly', label: 'Card only' },
  { key: 'productName', label: 'Product name', required: true },
];
export const IMPORT_MODES = {
  assortment: {
    label: 'Planogram: the product assigned to each slot',
    fields: [...MACHINE_FIELDS, { key: 'slot', label: 'Slot' }, { key: 'capacity', label: 'Slot capacity' },
      { key: 'price', label: 'Price' }, { key: 'currency', label: 'Currency' }, { key: 'effectiveFrom', label: 'Effective from' }],
  },
  stock: {
    label: 'Stock snapshot: units left, counted at a time',
    fields: [...MACHINE_FIELDS, { key: 'slot', label: 'Slot' }, { key: 'remaining', label: 'Units left', required: true },
      { key: 'observedAt', label: 'Counted at', required: true }],
  },
  sales: {
    label: 'Sales: one row per transaction',
    fields: [...MACHINE_FIELDS, { key: 'soldAt', label: 'Sold at', required: true }, { key: 'units', label: 'Units sold', required: true },
      { key: 'price', label: 'Price' }, { key: 'currency', label: 'Currency' }, { key: 'transactionId', label: 'Transaction ID' }],
  },
  refill: {
    label: 'Refills and removals: service records',
    fields: [...MACHINE_FIELDS, { key: 'slot', label: 'Slot' }, { key: 'observedAt', label: 'Serviced at', required: true },
      { key: 'value', label: 'Units', required: true }],
  },
};

// Headers whose meaning depends on the file ("qty" could be units sold or units left): never mapped automatically.
const AMBIGUOUS = /^(qty|quantity|count|units?|amount|total|level|value)$/;
const plain = (h) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const ambiguousHeaders = (headers = []) => headers.filter(h => AMBIGUOUS.test(plain(h)));

// Best-effort mapping of headers to the mode's fields by name. Each header is used at most once; the operator
// confirms or corrects it, and has to map ambiguous ones by hand.
export function guessMapping(headers = [], mode = 'assortment') {
  const keys = new Set((IMPORT_MODES[mode] || IMPORT_MODES.assortment).fields.map(f => f.key));
  const m = {};
  const used = new Set(ambiguousHeaders(headers));
  const set = (field, re) => {
    if (!keys.has(field)) return;
    const h = headers.find(x => !used.has(x) && re.test(plain(x)));
    if (h) { m[field] = h; used.add(h); }
  };
  set('machineExternalId', /(machine|device) (id|serial)|^serial|external/);
  set('machineName', /machine|vending|asset|location name/);
  set('building', /building|location|site/);
  set('floor', /floor/);
  set('latitude', /^lat$|latitude/);
  set('longitude', /^(long|lng|lon)$|longitude/);
  set('creditCardOnly', /credit|card only/);
  set('transactionId', /trans|txn|receipt|order id/);
  set('productName', /product|item|snack|sku/);
  set('slot', /slot|coil|selection|column|position/);
  set('capacity', /capacity|par|max/);
  set('price', /price|cost/);
  set('currency', /currency/);
  set('effectiveFrom', /effective|start|as of/);
  set('remaining', /remaining|on hand|left|in stock|current (level|stock)|inventory/);
  set('units', /units? sold|sold units|qty sold|quantity sold/);
  set('value', /added|removed|delta|filled|change/);
  set('soldAt', /sold at|sale (date|time)|date|time/);
  set('observedAt', /counted|observed|service|visit|as of|date|time/);
  return m;
}

// One canonical record per data row (row = the spreadsheet row number, header = 1). Only mapped fields are read.
export function csvRecords(csvText, mapping = {}) {
  const { rows } = parseCsv(csvText);
  return rows.map((row, idx) => {
    const get = (field) => (mapping[field] ? row[mapping[field]] : undefined);
    return {
      row: idx + 2,
      externalId: normStr(get('machineExternalId')),
      name: normStr(get('machineName')),
      building: normStr(get('building')),
      floor: normStr(get('floor')),
      latitude: normCoord(get('latitude')),
      longitude: normCoord(get('longitude')),
      creditCardOnly: normBool(get('creditCardOnly')),
      product: normStr(get('productName')),
      slot: normStr(get('slot')),
      capacity: normNum(get('capacity')),
      price: normPrice(get('price')),
      currency: normStr(get('currency'))?.toUpperCase(),
      effectiveFrom: normStr(get('effectiveFrom')),
      remaining: normNum(get('remaining')),
      observedAt: normStr(get('observedAt')),
      soldAt: normStr(get('soldAt')),
      units: normNum(get('units')),
      value: normNum(get('value')),
      transactionId: normStr(get('transactionId')),
    };
  });
}
