// U01: what a card, popup or detail view says about a machine, in one place. Only verified facts are stated;
// anything unknown returns null so the caller can say "not verified yet" instead of guessing.
import { ACCESS, PAYMENT_METHODS } from './fieldAudit.js';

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
    const no = refuses.length ? `not ${refuses.map(p => label(PAYMENT_METHODS, p)).join(', ')}` : '';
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
