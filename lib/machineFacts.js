// U01: what a card, popup or detail view says about a machine, in one place. Only verified facts are stated;
// anything unknown returns null so the caller can say "not verified yet" instead of guessing.
import { ACCESS, PAYMENT_METHODS } from './fieldAudit.js';
import { isOpenAt } from './hours.js';

const label = (list, id) => list.find(x => x.id === id)?.label || id;

// Building, floor and landmark, so a student can find it before opening directions.
export const whereLine = (m) => [m.building, m.floor, m.notes].map(s => (s || '').trim()).filter(Boolean).join(' · ');

export const accessLine = (m) => (m.access ? label(ACCESS, m.access) : null);

// Verified payment (field check) wins over the old survey's "credit card only" flag; neither known → null.
export function paymentLine(m) {
  const takes = m.paymentAccepted || [];
  const refuses = m.paymentNotAccepted || [];
  if (takes.length || refuses.length) {
    const yes = takes.length ? `Takes ${takes.map(p => label(PAYMENT_METHODS, p)).join(', ')}` : '';
    const no = refuses.length ? `${takes.length ? 'not' : "Doesn't take"} ${refuses.map(p => label(PAYMENT_METHODS, p)).join(', ')}` : '';
    return [yes, no].filter(Boolean).join(' · ');
  }
  return m.creditCardOnly ? 'Card only (from the 2026 survey)' : null;
}

// As the crow flies from the student's location: never presented as a walking distance or time.
export function distanceLabel(miles) {
  if (!Number.isFinite(miles)) return null;
  if (miles < 0.1) return `${Math.round((miles * 5280) / 10) * 10} ft straight-line`;
  return `${miles.toFixed(1)} mi straight-line`;
}

export function hoursLine(m, now) {
  if (!m.hours) return null;
  if (m.hours.always && !Object.keys(m.hours.exceptions || {}).length) return 'Open 24/7';
  return isOpenAt(m.hours, now) ? 'Open now' : 'Closed now';
}

// U02 filters. Getting into the building and paying at the machine are separate questions; each answers
// true / false / null (not verified). The old survey's card-only flag is not a verification.
const pays = (id) => (m) => (m.paymentAccepted?.includes(id) ? true : m.paymentNotAccepted?.includes(id) ? false : null);
const enters = (ok) => (m) => (m.access ? ok.includes(m.access) : null);
export const FILTERS = [
  { id: 'open_now', label: 'Open now', test: (m, now) => isOpenAt(m.hours, now) },
  { id: 'always_open', label: 'Open 24/7', test: (m) => (m.hours ? !!m.hours.always : null) },
  { id: 'anyone_enters', label: 'Anyone can get in', test: enters(['public']) },
  { id: 'dukecard_enters', label: 'DukeCard gets me in', test: enters(['public', 'card_entry']) },
  { id: 'food_points', label: 'Food Points', test: pays('food_points') },
  { id: 'dukecard', label: 'DukeCard', test: pays('dukecard') },
  { id: 'card', label: 'Debit/credit card', test: pays('card') },
  { id: 'cash', label: 'Cash', test: pays('cash') },
];
export const meets = (m, id, now) => FILTERS.find(f => f.id === id).test(m, now);

// One line for cards, detail and popups: what's verified, then what isn't.
export function factsLine(m, now) {
  const parts = [['Hours', hoursLine(m, now)], ['entry', accessLine(m)], ['payment', paymentLine(m)]];
  const known = parts.filter(([, v]) => v).map(([, v]) => v);
  const unknown = parts.filter(([, v]) => !v).map(([k]) => k);
  if (!known.length) return 'Hours, entry and payment not verified yet';
  if (!unknown.length) return known.join(' · ');
  const missing = unknown.join(' and ');
  return [...known, `${missing[0].toUpperCase()}${missing.slice(1)} not verified`].join(' · ');
}

