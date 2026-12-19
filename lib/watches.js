// F04: an in-app restock watch, kept on this device only (its own localStorage key, never read by analytics).
// A student watches a product at a machine while it reads sold out. The watch alerts only on a credible "in stock"
// newer than that known absence, once per return; a newer sold-out re-arms it. Credible means a verified source
// (operator, import, field check) or two separate student reports: one report alone doesn't alert. Expired or
// unknown stock never counts as a return. Browser notifications aren't built (they need consent, quiet hours and
// revised disclosures first).
import { itemStock } from './stockState.js';
import { readStored, writeStored } from './favorites.js';

export const WATCHES_KEY = 'munchr_watches';
const MAX = 20;
const same = (w, machineId, product) => String(w.machineId) === String(machineId) && w.product === product;
const ms = (iso) => (iso ? Date.parse(iso) : -Infinity);

export const readWatches = (storage) => readStored(storage, WATCHES_KEY,
  w => w.machineId != null && typeof w.product === 'string' && typeof w.label === 'string' && typeof w.absentAsOf === 'string');

export const isWatched = (list, machineId, product) => list.some(w => same(w, machineId, product));

// Start watching from a known absence (its time), or stop.
export function toggleWatch(storage, { machineId, product, label, absentAsOf }) {
  const list = readWatches(storage);
  const next = isWatched(list, machineId, product) ? list.filter(w => !same(w, machineId, product))
    : [{ machineId, product, label, absentAsOf, backAsOf: null, pending: false }, ...list].slice(0, MAX);
  return writeStored(storage, WATCHES_KEY, next, list);
}

export const credibleReturn = (s) => s.state === 'available' && (s.reason !== 'student_report' || s.reports >= 2);

// Each watch against today's catalog: the updated list and the alerts that are new on this check.
export function checkWatches(list, machines, now) {
  const alerts = [];
  const next = list.map(w => {
    const machine = machines.find(m => String(m.id) === String(w.machineId));
    if (!machine || !(machine.products || []).includes(w.product)) return { ...w, gone: true };
    const s = itemStock(machine, w.product, now);
    const armed = ms(w.backAsOf) < ms(w.absentAsOf);
    if (s.state === 'sold_out' && ms(s.asOf) > ms(w.absentAsOf)) return { ...w, gone: false, absentAsOf: s.asOf };
    if (armed && credibleReturn(s) && ms(s.asOf) > ms(w.absentAsOf)) {
      alerts.push({ machineId: w.machineId, product: w.product, label: w.label, asOf: s.asOf, stock: s });
      return { ...w, gone: false, backAsOf: s.asOf, pending: true };
    }
    return { ...w, gone: false };
  });
  return { list: next, alerts };
}

export const dismissAlert = (list, machineId, product) => list.map(w => (same(w, machineId, product) ? { ...w, pending: false } : w));
// Persist a checked or dismissed list (the "gone" mark is worked out again on each check, so it isn't stored).
export const saveWatches = (storage, list) => writeStored(storage, WATCHES_KEY, list.map(({ gone, ...w }) => w), list);
