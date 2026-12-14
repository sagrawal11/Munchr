// C02: the student submission contract, shared by POST /api/submit and the pages that call it.
// Pure: no I/O, so validation and sanitizing are unit-tested directly (lib/submissions.test.js).
import { PAYMENT_METHODS, ACCESS } from './fieldAudit.js';
import { STOCK_DEFAULTS } from './stockState.js';
import { campusFromLocation } from './campus.js';

// What a student can say about a machine (spec §07 table) and how each one is stored.
//   product: the report is about one product   expiresMs: how long it counts as current evidence
//   details: the closed values for `detail` (machine-level reports)
export const REPORT_OUTCOMES = {
  found:       { kind: 'sighting',    product: true,  expiresMs: STOCK_DEFAULTS.studentSightingMs },
  sold_out:    { kind: 'sold_out',    product: true,  expiresMs: STOCK_DEFAULTS.studentSoldOutMs },
  // A single report never deletes a listing: it reads as "under review" until an operator decides (C03).
  not_carried: { kind: 'not_carried', product: true },
  cant_get_in: { kind: 'access',      product: false, details: ACCESS.map(a => a.id).filter(id => id !== 'public').concat('locked') },
  broken:      { kind: 'equipment',   product: false, details: ['wont_vend', 'no_power', 'display', 'other'] },
  payment:     { kind: 'payment',     product: false, details: PAYMENT_METHODS.map(p => p.id) },
};

// Student-facing wording for the follow-up question after a machine-level report.
export const DETAIL_LABELS = {
  ...Object.fromEntries(ACCESS.map(a => [a.id, a.label])),
  locked: 'Building or room was locked',
  wont_vend: "Took payment but didn't vend",
  no_power: 'No power',
  display: 'Screen or keypad broken',
  other: 'Something else',
  ...Object.fromEntries(PAYMENT_METHODS.map(p => [p.id, p.label])),
};

export const SUBMISSION_WINDOWS = {
  undoMs: 30 * 60_000,      // the same session can take a report back for this long
  supersedeMs: 30 * 60_000, // a newer answer from the same session replaces its older one for the same item
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v) => (typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : null);
const str = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
const machineId = (v) => {
  const n = typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n > 0 ? n : null;
};

// Free text is minimized before it is stored: control and invisible characters, links, emails and
// phone-number-like runs are removed, whitespace collapsed, length capped. Returns null if nothing is left.
export function sanitizeText(v, max = 80) {
  if (typeof v !== 'string') return null;
  const s = v.normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S*/gi, ' ')
    .replace(/[^\s@]+@[^\s@]+/g, ' ')
    .replace(/(?:\+?\d[\s().-]*){7,}/g, ' ')
    .replace(/[<>{}[\]\\`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s ? s.slice(0, max).trim() : null;
}

/**
 * Validate one submission body. Returns { ok: true, value } or { ok: false, error }.
 *   report:  { type:'report', submission_id, session_id, machine_id, outcome, product?, detail?, search_id? }
 *   undo:    { type:'undo', submission_id (of the report), session_id }
 *   request: { type:'request', submission_id, session_id, text, machine_id?, building?, campus?, search_id? }
 */
export function validateSubmission(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body' };
  const base = {
    type: body.type,
    submission_id: uuid(body.submission_id),
    session_id: str(body.session_id, 100),
    search_id: uuid(body.search_id),
    is_test: body.is_test === true,
  };
  if (!base.submission_id) return { ok: false, error: 'missing_submission_id' };
  if (!base.session_id) return { ok: false, error: 'missing_session_id' };

  if (body.type === 'undo') return { ok: true, value: base };

  if (body.type === 'report') {
    const rule = REPORT_OUTCOMES[body.outcome];
    if (!rule) return { ok: false, error: 'invalid_outcome' };
    const machine_id = machineId(body.machine_id);
    if (!machine_id) return { ok: false, error: 'missing_machine' };
    const product = rule.product ? str(body.product, 200) : null;
    if (rule.product && !product) return { ok: false, error: 'missing_product' };
    // Optional: a student may not know which payment method failed. Anything outside the closed set is refused.
    const detail = rule.details && body.detail != null && body.detail !== '' ? body.detail : null;
    if (detail != null && !rule.details.includes(detail)) return { ok: false, error: 'invalid_detail' };
    return { ok: true, value: { ...base, outcome: body.outcome, kind: rule.kind, machine_id, product, detail } };
  }

  if (body.type === 'request') {
    const text = sanitizeText(body.text);
    if (!text) return { ok: false, error: 'missing_text' };
    const campus = body.campus == null || body.campus === '' ? null : ['west', 'east'].includes(body.campus) ? body.campus : undefined;
    if (campus === undefined) return { ok: false, error: 'invalid_campus' };
    const machine_id = body.machine_id == null || body.machine_id === '' ? null : machineId(body.machine_id);
    if (machine_id === null && body.machine_id != null && body.machine_id !== '') return { ok: false, error: 'invalid_machine' };
    return { ok: true, value: { ...base, text, machine_id, building: str(body.building, 200), campus } };
  }

  return { ok: false, error: 'invalid_type' };
}

// Student-facing message for a failed submission. The input is always kept, and a retry reuses the same
// submission id, so trying again can never count twice.
export function submitErrorMessage(status, error) {
  if (status === 0) return "We couldn't reach Munchr, so it isn't saved yet. Check your connection and try again.";
  if (status === 429) return 'Too many reports from here right now. Wait a minute and try again.';
  if (error === 'paused') return "Reports are paused for now, so this isn't saved. Try again later.";
  if (error === 'conflicting_context') return 'This link points to two different places. Pick the building you mean.';
  if (status === 404) return "That machine or product isn't in the current catalog.";
  if (status === 409 && error === 'undo_expired') return 'Too late to undo that one.';
  if (status >= 400 && status < 500) return 'Something in that report looks off. Check it and try again.';
  return "We couldn't save that. Try again.";
}

// U03: what a /request link means against the active catalog. ?machine=<id> (or a machine name, from older
// printed codes), optional legacy ?building= and ?campus=. A machine that isn't in the catalog falls back to the
// building or campus instead of failing; a building or campus that contradicts the machine is a conflict for
// the student to resolve, never a guess. `ready` is false until the live catalog has answered.
export function resolveRequestContext({ machineParam, buildingParam, campusParam, machines = [], ready = true }) {
  const campus = ['west', 'east'].includes(campusParam) ? campusParam : null;
  const machine = machineParam
    ? machines.find(m => String(m.id) === String(machineParam)) || machines.find(m => m.name === machineParam) || null
    : null;
  if (machine) {
    const machineCampus = campusFromLocation(machine.location);
    const buildingClash = buildingParam && buildingParam !== machine.building;
    const campusClash = campus && machineCampus !== 'unknown' && campus !== machineCampus;
    if (buildingClash || campusClash) {
      return { machine: null, building: null, campus: null, conflict: { machine, building: buildingClash ? buildingParam : null } };
    }
    return { machine, building: machine.building, campus: machineCampus === 'unknown' ? campus : machineCampus, conflict: null };
  }
  const building = buildingParam && machines.some(m => m.building === buildingParam) ? buildingParam : null;
  return {
    machine: null, building, campus, conflict: null,
    unknownMachine: Boolean(machineParam) && ready,
    unknownBuilding: Boolean(buildingParam) && !building && ready,
  };
}

