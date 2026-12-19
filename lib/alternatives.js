// H02 alternatives: when nothing usable matched, up to three products of the same kind (getProductLabel, so a
// "Diet Soda" is never swapped for a sugared one), each at its nearest machine whose evidence isn't sold out or
// disputed. Only what the catalog knows is said: where, how far, the doors and the stock evidence. No allergy or
// nutrition claims. "Snack" is the label for anything the rules don't recognise, so it gets no alternatives.
import { getProductLabel } from '../src/data/productCategories.js';
import { calculateDistance } from '../src/utils/distance.js';
import { normalizeText } from './matcher.js';
import { itemStock, STOCK_RANK } from './stockState.js';

const DIET = /\b(diet|zero|sugar ?free|no sugar)\b/i;
const asOf = (s) => (s.asOf ? Date.parse(s.asOf) : -Infinity);

export function alternativesFor(term, machines, { from = null, now = Date.now(), max = 3, exclude = [] } = {}) {
  const kind = getProductLabel(term);
  if (!normalizeText(term) || kind === 'Snack') return [];
  const skip = new Set([term, ...exclude].map(normalizeText));
  const located = machines.filter(m => Array.isArray(m.location));
  const names = [...new Set(located.flatMap(m => m.products || []))]
    .filter(p => !skip.has(normalizeText(p)) && getProductLabel(p) === kind && (!DIET.test(term) || DIET.test(p)));
  const out = [];
  for (const product of names) {
    const usable = located.filter(m => m.products.includes(product))
      .map(m => ({ machine: m, stock: itemStock(m, product, now) }))
      .filter(x => STOCK_RANK[x.stock.state] < 2)
      .map(x => ({ ...x, miles: from ? calculateDistance(from[0], from[1], x.machine.location[0], x.machine.location[1]) : null }));
    if (!usable.length) continue;
    usable.sort((a, b) => (from ? a.miles - b.miles : 0) || STOCK_RANK[a.stock.state] - STOCK_RANK[b.stock.state] || asOf(b.stock) - asOf(a.stock));
    const best = usable[0];
    out.push({ product, machine: best.machine, miles: best.miles, access: best.machine.access ?? null, stock: best.stock, carriers: usable.length });
  }
  out.sort((a, b) => (from ? a.miles - b.miles : STOCK_RANK[a.stock.state] - STOCK_RANK[b.stock.state] || b.carriers - a.carriers)
    || a.product.localeCompare(b.product));
  return out.slice(0, max);
}
