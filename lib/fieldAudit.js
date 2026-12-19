// F01 field audit: turn one cabinet's phone checklist into database writes. Pure, so it's tested without a DB.
// Nothing here is a photo or a guess: unknown answers write nothing and leave earlier facts in place.

import { parseHours } from './hours.js';

export const EQUIPMENT_TYPES = [
  { id: 'snack', label: 'Snack' }, { id: 'drink', label: 'Drink' }, { id: 'combo', label: 'Combo' },
  { id: 'cooler', label: 'Cooler' }, { id: 'micro_market', label: 'Micro-market' }, { id: 'other', label: 'Other' },
];
export const PAYMENT_METHODS = [
  { id: 'card', label: 'Debit/credit card' }, { id: 'cash', label: 'Cash' }, { id: 'dukecard', label: 'DukeCard' },
  { id: 'food_points', label: 'Food Points' }, { id: 'mobile', label: 'Mobile pay' },
];
export const ACCESS = [
  { id: 'public', label: 'Open to anyone' }, { id: 'card_entry', label: 'Card swipe to enter' },
  { id: 'residents_only', label: 'Residents only' }, { id: 'restricted', label: 'Restricted / staff only' },
];
// What the auditor could see for one product. 'unknown' (opaque slot, not checked) writes nothing.
export const PRODUCT_CHECKS = {
  seen: { kind: 'sighting' },
  empty: { kind: 'sold_out', remaining_count: 0 },
  absent: { kind: 'not_carried' },
};

const ids = (list) => list.map(x => x.id);
const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null;

/**
 * @param {{ machineId: number,
 *           facts: { floor?, landmark?, assetLabel?, equipmentType?, access?, serviceContact?, hours? (lib/hours.js text),
 *                    payment?: Record<string, 'yes'|'no'|'unknown'> },
 *           checks: Array<{ productId: number, result: 'seen'|'empty'|'absent'|'unknown', at: Date, assisted?: boolean }>,
 *           now?: Date }} input
 * @returns {{ machine: object, observations: object[] }} the machines update and the observations insert
 */
export function buildAuditWrites({ machineId, facts = {}, checks = [], now = new Date() }) {
  const machine = { verified_at: now.toISOString() };
  const set = (key, value) => { if (value != null) machine[key] = value; };
  set('floor', clean(facts.floor, 80));
  set('notes', clean(facts.landmark, 300));
  set('asset_label', clean(facts.assetLabel, 80));
  set('service_contact', clean(facts.serviceContact, 120));
  set('equipment_type', ids(EQUIPMENT_TYPES).includes(facts.equipmentType) ? facts.equipmentType : null);
  set('access', ids(ACCESS).includes(facts.access) ? facts.access : null);
  if (String(facts.hours ?? '').trim()) {
    const h = parseHours(facts.hours);
    if (!h.ok) throw new Error(`Couldn't read the hours: ${h.error}`); // the form checks first; never store a guess
    machine.hours = h.hours;
  }
  const pay = facts.payment || {};
  if (ids(PAYMENT_METHODS).some(id => pay[id] === 'yes' || pay[id] === 'no')) {
    machine.payment_accepted = ids(PAYMENT_METHODS).filter(id => pay[id] === 'yes');
    machine.payment_not_accepted = ids(PAYMENT_METHODS).filter(id => pay[id] === 'no');
  }

  const observations = checks
    .filter(c => PRODUCT_CHECKS[c.result] && c.productId != null)
    .map(c => ({
      machine_id: machineId,
      product_id: c.productId,
      source: 'field_audit',
      ...PRODUCT_CHECKS[c.result],
      // A sighting the reviewer accepted from a photo proposal (F02) says so; the reviewer is still the source.
      ...(c.assisted && c.result === 'seen' ? { detail: 'photo_assist' } : {}),
      // Each product keeps its own check time. A phone clock running fast can't put a check in the future.
      observed_at: new Date(Math.min(new Date(c.at).getTime(), now.getTime())).toISOString(),
    }));
  return { machine, observations };
}
