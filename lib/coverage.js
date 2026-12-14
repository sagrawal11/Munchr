// Geographic coverage (G01, spec §15): which buildings have a machine carrying a product within a walking limit, and
// how many more one added placement would cover. A pure function of the catalog, so it runs before any student
// traffic exists. It ignores access, machine type and who actually visits: a residence hall can look well placed and
// serve few people. The checks G02 asks for (doors, refrigeration, slots, agreements) come before recommending a site.
import { calculateDistance } from '../src/utils/distance.js';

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

// Feet from each building point to its nearest machine carrying the product (Infinity when none does).
function nearest(points, machines, product) {
  const carriers = machines.filter(m => located(m) && carries(m, product));
  return { carriers, best: points.map(p => Math.min(Infinity, ...carriers.map(m => feet(p.lat, p.lng, m)))) };
}

export function coverage(machines, product, { limitFt = 1000 } = {}) {
  const points = buildingPoints(machines);
  const { carriers, best } = nearest(points, machines, product);
  return { product, limitFt, carriers: carriers.length, buildings: points.length, inRange: best.filter(d => d <= limitFt).length };
}

// Adding the product at one machine: buildings that move from beyond the limit to within it, and the total distance
// saved across all buildings (the tie-breaker).
export function placementGain(machines, product, id, { limitFt = 1000 } = {}) {
  const points = buildingPoints(machines);
  const { best } = nearest(points, machines, product);
  const site = machines.find(m => m.id === id);
  const newly = [];
  let savedFt = 0;
  points.forEach((p, i) => {
    const d = feet(p.lat, p.lng, site);
    if (Number.isFinite(best[i]) && d < best[i]) savedFt += best[i] - d;
    if (best[i] > limitFt && d <= limitFt) newly.push(p.building);
  });
  return { id, building: site.building, gain: newly.length, newly, savedFt };
}

// Every eligible machine (located, has listed items, doesn't carry it yet), best first: gain, then distance saved.
export function rankPlacements(machines, product, opts) {
  return machines
    .filter(m => located(m) && (m.products || []).length > 0 && !carries(m, product))
    .map(m => placementGain(machines, product, m.id, opts))
    .sort((a, b) => b.gain - a.gain || b.savedFt - a.savedFt);
}

// Placements one at a time, recomputing after each so overlapping gains count once (G03). Stops when nothing helps.
export function greedyPlacements(machines, product, k, opts) {
  let catalog = machines;
  const steps = [];
  for (let i = 0; i < k; i++) {
    const [top] = rankPlacements(catalog, product, opts);
    if (!top || top.gain === 0) break;
    catalog = catalog.map(m => (m.id === top.id ? { ...m, products: [...m.products, product] } : m));
    steps.push({ ...top, inRange: coverage(catalog, product, opts).inRange });
  }
  return steps;
}
