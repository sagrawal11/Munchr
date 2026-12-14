// Student search engine, moved verbatim out of app/page.js so it can be tested.
import { matchCategoryTerm, productMatchesCategory } from '../src/data/productCategories.js';
import { calculateDistance } from '../src/utils/distance.js';

// ============== SEARCH SYSTEM ==============

export const createProductAliases = () => ({
  'purple doritos': 'doritos spicy sweet chili',
  'spicy sweet chili doritos': 'doritos spicy sweet chili',
  'spicy doritos': 'doritos spicy sweet chili',
  'sweet chili doritos': 'doritos spicy sweet chili',
  'red doritos': 'doritos nacho cheese',
  'orange doritos': 'doritos nacho cheese',
  'nacho cheese doritos': 'doritos nacho cheese',
  'classic doritos': 'doritos nacho cheese',
  'cheese doritos': 'doritos nacho cheese',
  'nacho doritos': 'doritos nacho cheese',
  'blue doritos': 'doritos cool ranch',
  'cool ranch doritos': 'doritos cool ranch',
  'ranch doritos': 'doritos cool ranch',
  'classic lays': 'lays classic',
  'original lays': 'lays classic',
  'regular lays': 'lays classic',
  'bbq lays': 'lays barbecue',
  'lays bbq': 'lays barbecue',
  'barbecue lays': 'lays barbecue',
  'sour cream and onion lays': 'lays sour cream & onion',
  'lays sour cream and onion': 'lays sour cream & onion',
  'sour cream & onion lays': 'lays sour cream & onion',
  'salt and vinegar lays': 'lays salt & vinegar',
  'lays salt and vinegar': 'lays salt & vinegar',
  'salt & vinegar lays': 'lays salt & vinegar',
  'salt lays': 'lays salt & vinegar',
  'regular cheetos': 'cheetos',
  'original cheetos': 'cheetos',
  'spicy cheetos': 'cheetos cheddar jalepeno',
  'hot cheetos': 'cheetos cheddar jalepeno',
  'cheetos cheddar & jalepeno': 'cheetos cheddar jalepeno',
  'cheetos cheddar and jalepeno': 'cheetos cheddar jalepeno',
  'cheddar and jalepeno cheetos': 'cheetos cheddar jalepeno',
  'cheddar & jalepeno cheetos': 'cheetos cheddar jalepeno',
  'coke': 'coca cola',
  'coca-cola': 'coca cola',
  'classic coke': 'coca cola',
  'diet coca cola': 'diet coke',
  'coca cola zero': 'coke zero',
  'mtn dew': 'mountain dew',
  'dew': 'mountain dew',
  'dr pepper': 'dr. pepper',
  'doctor pepper': 'dr. pepper',
  'reeses': "reese's peanut butter cups",
  'reeses cups': "reese's peanut butter cups",
  'reeses peanut butter cups': "reese's peanut butter cups",
  "reese's cups": "reese's peanut butter cups",
  'peanut butter cups': "reese's peanut butter cups",
  'chocolate peanut butter cups': "reese's peanut butter cups",
  'kit kat': 'kitkat',
  'kit-kat': 'kitkat',
  "snicker's": 'snickers',
});

export const normalizeProductName = (product) =>
  product.toLowerCase().replace(/['']/g, '').replace(/[&]/g, 'and').replace(/\s+/g, ' ').trim();

export class VendingMachineSearch {
  constructor(machines) {
    this.machines = machines;
    this.aliasLookup = {};
    Object.entries(createProductAliases()).forEach(([alias, canonical]) => {
      this.aliasLookup[normalizeProductName(alias)] = normalizeProductName(canonical);
    });
  }

  getCanonical(term) {
    const n = normalizeProductName(term);
    return this.aliasLookup[n] || n;
  }

  productMatches(machineProduct, searchTerm) {
    const norm = normalizeProductName(machineProduct);
    const canonical = this.getCanonical(searchTerm);
    return norm.includes(canonical) || this.getCanonical(machineProduct).includes(canonical);
  }

  search(searchTerm, userLocation = null) {
    if (!searchTerm.trim()) return { results: [], searchType: 'empty' };
    const norm = normalizeProductName(searchTerm);
    // Need-state / category search ("energy drink", "protein", "chips", "healthy")
    // takes precedence over brand-name matching when the query is a recognized term.
    const categoryMatch = matchCategoryTerm(searchTerm);
    if (categoryMatch) {
      const categoryResults = this.searchByCategory(categoryMatch, userLocation);
      if (categoryResults.results.length > 0) return categoryResults;
    }
    const productResults = this.searchByProduct(norm, userLocation);
    if (productResults.results.length > 0) return productResults;
    return this.searchByLocation(norm, userLocation);
  }

  searchByCategory(match, userLocation) {
    const results = [];
    this.machines.forEach(machine => {
      const matchingProducts = machine.products.filter(p => productMatchesCategory(p, match));
      if (matchingProducts.length > 0) {
        results.push({ machine, products: matchingProducts, searchType: 'product', relevanceScore: matchingProducts.length });
      }
    });
    if (userLocation) {
      results.forEach(r => {
        r.distance = calculateDistance(userLocation.latitude, userLocation.longitude, r.machine.location[0], r.machine.location[1]);
      });
      results.sort((a, b) => a.distance - b.distance);
    } else {
      results.sort((a, b) => b.relevanceScore - a.relevanceScore);
    }
    return { results, searchType: 'product' };
  }

  searchByProduct(searchTerm, userLocation) {
    const results = [];
    this.machines.forEach(machine => {
      const matchingProducts = machine.products.filter(p => this.productMatches(p, searchTerm));
      if (matchingProducts.length > 0) {
        results.push({ machine, products: matchingProducts, searchType: 'product', relevanceScore: matchingProducts.length });
      }
    });
    if (userLocation) {
      results.forEach(r => {
        r.distance = calculateDistance(userLocation.latitude, userLocation.longitude, r.machine.location[0], r.machine.location[1]);
      });
      results.sort((a, b) => a.distance - b.distance);
    } else {
      results.sort((a, b) => b.relevanceScore - a.relevanceScore);
    }
    return { results, searchType: 'product' };
  }

  searchByLocation(locationTerm, userLocation) {
    const results = [];
    this.machines.forEach(machine => {
      if (
        normalizeProductName(machine.name).includes(locationTerm) ||
        normalizeProductName(machine.building).includes(locationTerm)
      ) {
        results.push({ machine, products: machine.products, searchType: 'location', relevanceScore: 1 });
      }
    });
    if (userLocation) {
      results.forEach(r => {
        r.distance = calculateDistance(userLocation.latitude, userLocation.longitude, r.machine.location[0], r.machine.location[1]);
      });
      results.sort((a, b) => a.distance - b.distance);
    }
    return { results, searchType: 'location' };
  }
}
