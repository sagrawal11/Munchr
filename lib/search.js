// Student search: resolves intent with the shared matcher (lib/matcher.js), then ranks machines.
// Matching lives in the matcher only; this file adds distance and ordering.
import { resolveIntent, machinesFor } from './matcher.js';
import { calculateDistance } from '../src/utils/distance.js';

const SEARCH_TYPE = { product: 'product', family: 'product', category: 'product', building: 'location' };

export class VendingMachineSearch {
  constructor(machines) {
    this.machines = machines;
  }

  /**
   * @param {string} searchTerm
   * @param {{latitude:number, longitude:number}|null} userLocation
   * @param {{type:string,id:string}} [pick]  explicit suggestion the student tapped
   * @returns {{ results: Array, searchType: string, intent: object }}
   */
  search(searchTerm, userLocation = null, pick = undefined) {
    const intent = resolveIntent(searchTerm, this.machines, { pick });
    const searchType = SEARCH_TYPE[intent.type] || intent.type; // empty | ambiguous | unknown
    const results = machinesFor(intent, this.machines).map(r => ({
      ...r,
      searchType,
      relevanceScore: searchType === 'location' ? 1 : r.products.length,
    }));
    if (userLocation) {
      results.forEach(r => {
        r.distance = calculateDistance(userLocation.latitude, userLocation.longitude, r.machine.location[0], r.machine.location[1]);
      });
    }
    // Machines with the exact product first (a Diet Dr. Pepper-only machine never outranks Dr. Pepper),
    // then nearest when we know where the student is, else most matching products.
    results.sort((a, b) => (b.exact - a.exact) || (userLocation ? a.distance - b.distance : b.relevanceScore - a.relevanceScore));
    return { results, searchType, intent };
  }
}
