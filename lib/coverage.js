// Geographic coverage (G01, spec §15): which buildings have a machine carrying a product within a walking limit, and
// how many more one added placement would cover. A pure function of the catalog, so it runs before any student
// traffic exists. It ignores access, machine type and who actually visits: a residence hall can look well placed and
// serve few people. The checks G02 asks for (doors, refrigeration, slots, agreements) come before recommending a site.
import { calculateDistance } from '../src/utils/distance.js';
import { categorizeProduct } from '../src/data/productCategories.js';
import { isOpenAt, formatHours } from './hours.js';

const feet = (lat, lng, m) => calculateDistance(lat, lng, m.location[0], m.location[1]) * 5280;
const located = (m) => Array.isArray(m.location) && Number.isFinite(m.location[0]) && Number.isFinite(m.location[1]);
const carries = (m, product) => (m.products || []).includes(product);

// One point per building: the mean of its machines' coordinates.
export function buildingPoints(machines) {
  const by = new Map();
  for (const m of machines.filter(located)) {
    const g = by.get(m.building) || { building: m.building, lat: 0, lng: 0, n: 0 };
    g.lat += m.location[0]; g.lng += m.location[1]; g.n += 1;
    by.set(m.building, g);
  }
  return [...by.values()].map(({ building, lat, lng, n }) => ({ building, lat: lat / n, lng: lng / n }));
}

// Feet from each building point to its nearest usable machine carrying the product (Infinity when none does).
// usable(m) narrows which carriers count (open at a time, say) without changing which buildings are counted.
function nearest(points, machines, product, usable = () => true) {
  const carriers = machines.filter(m => located(m) && carries(m, product) && usable(m));
  return { carriers, best: points.map(p => Math.min(Infinity, ...carriers.map(m => feet(p.lat, p.lng, m)))) };
}

// weights (G03): demand per building, { building: count }. With them, results also carry the demand reached.
const weigh = (weights, buildings) => (weights ? buildings.reduce((s, b) => s + (weights[b] || 0), 0) : null);

export function coverage(machines, product, { limitFt = 1000, usable, weights } = {}) {
  const points = buildingPoints(machines);
  const { carriers, best } = nearest(points, machines, product, usable);
  const covered = points.filter((p, i) => best[i] <= limitFt).map(p => p.building);
  return { product, limitFt, carriers: carriers.length, buildings: points.length, inRange: covered.length, covered, demand: weigh(weights, covered) };
}

// Adding the product at one machine: buildings that move from beyond the limit to within it, and the total distance
// saved across all buildings (the tie-breaker).
export function placementGain(machines, product, id, { limitFt = 1000, usable, weights } = {}) {
  const points = buildingPoints(machines);
  const { best } = nearest(points, machines, product, usable);
  const site = machines.find(m => m.id === id);
  const newly = [];
  let savedFt = 0;
  points.forEach((p, i) => {
    const d = feet(p.lat, p.lng, site);
    if (Number.isFinite(best[i]) && d < best[i]) savedFt += best[i] - d;
    if (best[i] > limitFt && d <= limitFt) newly.push(p.building);
  });
  return { id, building: site.building, gain: newly.length, newly, savedFt, weighted: weigh(weights, newly) };
}

// Every eligible machine (located, has listed items, doesn't carry it yet), best first: demand reached (when
// weighted), then buildings, then distance saved.
export function rankPlacements(machines, product, opts) {
  return machines
    .filter(m => located(m) && (m.products || []).length > 0 && !carries(m, product))
    .map(m => placementGain(machines, product, m.id, opts))
    .sort((a, b) => (b.weighted ?? 0) - (a.weighted ?? 0) || b.gain - a.gain || b.savedFt - a.savedFt);
}

// Placements one at a time, recomputing after each so overlapping gains count once (G03). Stops when nothing helps.
export function greedyPlacements(machines, product, k, opts) {
  let catalog = machines;
  const steps = [];
  for (let i = 0; i < k; i++) {
    const [top] = rankPlacements(catalog, product, opts);
    if (!top || (opts?.weights ? top.weighted : top.gain) === 0) break;
    catalog = catalog.map(m => (m.id === top.id ? { ...m, products: [...m.products, product] } : m));
    steps.push({ ...top, inRange: coverage(catalog, product, opts).inRange });
  }
  return steps;
}

// Coverage at a chosen time (G02): carriers known to be closed never count; those with unverified hours count only
// in the upper bound. Without a time it's one number.
export function coverageRange(machines, product, { at, limitFt } = {}) {
  if (at == null) {
    const n = coverage(machines, product, { limitFt }).inRange;
    return { low: n, high: n };
  }
  const open = (m) => isOpenAt(m.hours, at);
  return {
    low: coverage(machines, product, { limitFt, usable: m => open(m) === true }).inRange,
    high: coverage(machines, product, { limitFt, usable: m => open(m) !== false }).inRange,
  };
}

// Site checks (G02): what has to be true before a machine is suggested for a product. Unknown stays unknown: slot
// space and operator agreements aren't in the catalog, so they stay open until someone confirms them.
const DRINKS = new Set(['Coffee', 'Diet Soda', 'Energy Drink', 'Energy/Electrolyte Drinks', 'Juice', 'Protein Shake',
  'Soda', 'Sodas & Drinks', 'Sports Drink', 'Tea', 'Water']);
export const isDrink = (product) => DRINKS.has(categorizeProduct(product));
const HOLDS = { drink: ['drink', 'cooler', 'combo', 'micro_market'], snack: ['snack', 'combo', 'micro_market'] };
const ENTRY = {
  public: ['ok', 'Open to everyone'],
  card_entry: ['limited', 'Card entry: only cardholders can reach it'],
  residents_only: ['limited', 'Residents only'],
  restricted: ['fail', 'Restricted area'],
};

export function siteChecks(machine, product) {
  const drink = isDrink(product);
  const type = machine.equipmentType;
  const kind = drink ? 'drinks' : 'snacks';
  const fit = !type || type === 'other'
    ? ['unknown', drink && (machine.products || []).some(isDrink)
      ? 'Machine type not checked; it sells drinks now, so it likely holds and chills them'
      : `Machine type not checked; make sure it can hold${drink ? ' and chill' : ''} ${kind}`]
    : HOLDS[drink ? 'drink' : 'snack'].includes(type)
      ? ['ok', `Checked: ${type.replace('_', ' ')} machine`]
      : ['fail', `Checked: ${type.replace('_', ' ')} machine, not suited to ${kind}`];
  const entry = ENTRY[machine.access] || ['unknown', 'Entry not checked'];
  return [
    { id: 'fit', label: drink ? 'Holds and chills drinks' : 'Holds snacks', state: fit[0], note: fit[1] },
    { id: 'entry', label: 'Doors', state: entry[0], note: entry[1] },
    { id: 'hours', label: 'Hours', state: machine.hours ? 'ok' : 'unknown', note: machine.hours ? `Checked: ${formatHours(machine.hours)}` : 'Hours not checked' },
    { id: 'slot', label: 'Free slot', state: 'unknown', note: `Not known; ${(machine.products || []).length} items listed now` },
    { id: 'agreement', label: 'Operator agreement', state: 'unknown', note: 'Check that the agreement covers adding it' },
  ];
}

export const siteVerdict = (checks) => ({
  suitable: !checks.some(c => c.state === 'fail'),
  open: checks.filter(c => c.state === 'unknown' || c.state === 'limited').length,
});

// G03: demand that adding the product to an existing machine can't reach. A building with demand in at least
// minWeeks campus weeks, beyond the limit of every carrier, and with no suitable machine within the limit (none
// left, or all ruled out by a site check), is estimated as a new site at its own building point. Demand from a
// building with no machine has no point to measure from, so it comes back as unplaced rather than guessed.
// ponytail: one site per building, no clustering of neighbouring outside buildings; add it when sites crowd.
export function demandOutside(machines, product, demand, { limitFt = 1000, minWeeks = 2 } = {}) {
  const points = new Map(buildingPoints(machines).map(p => [p.building, p]));
  const { best } = nearest([...points.values()], machines, product);
  const reach = new Map([...points.keys()].map((b, i) => [b, best[i]]));
  const sites = machines.filter(m => located(m) && (m.products || []).length > 0 && !carries(m, product)
    && siteVerdict(siteChecks(m, product)).suitable);
  const newSites = [];
  const unplaced = [];
  for (const d of demand) {
    const p = points.get(d.building);
    if (!p) { unplaced.push(d); continue; }
    if (d.weeks < minWeeks || reach.get(d.building) <= limitFt) continue;
    if (!sites.some(m => feet(p.lat, p.lng, m) <= limitFt)) newSites.push(d);
  }
  return { newSites, unplaced };
}
