import { describe, it, expect } from 'vitest';
import { resolveIntent, machinesFor, suggest, normalizeText, productId, MATCHER_VERSION, INTENT_TYPES, INTENT_SOURCES } from './matcher.js';
import { LEGACY_ALIAS_KEYS } from '../tests/fixtures/legacy-aliases.js';
import { vendingMachines } from '../src/data/vendingMachines.js';

const resolve = (q, opts) => resolveIntent(q, vendingMachines, opts);
const count = (q, opts) => machinesFor(resolve(q, opts), vendingMachines).length;
const productsAt = (q) => new Set(machinesFor(resolve(q), vendingMachines).flatMap(r => r.products));

describe('normalizeText / productId', () => {
  it('folds case, punctuation, apostrophes, & and accents', () => {
    expect(normalizeText("  Reese's  Cups ")).toBe('reeses cups');
    expect(normalizeText('Dr. Pepper')).toBe('dr pepper');
    expect(normalizeText('Lays Salt & Vinegar')).toBe('lays salt and vinegar');
    expect(normalizeText('Jalapeño')).toBe('jalapeno');
  });
  it('gives stable slug ids', () => {
    expect(productId('KitKat')).toBe('kitkat');
    expect(productId("Reese's Peanut Butter Cups")).toBe('reeses-peanut-butter-cups');
  });
});

// §05 regression fixtures: expected treatment, not old counts.
describe('§05 fixture table', () => {
  it('Purple Doritos → Doritos Spicy Sweet Chili', () => {
    const i = resolve('Purple Doritos');
    expect(i).toMatchObject({ type: 'product', primaryProductId: 'doritos-spicy-sweet-chili' });
    expect(count('Purple Doritos')).toBe(11);
  });
  it('Kit Kat → the KitKat product id', () => {
    expect(resolve('Kit Kat')).toMatchObject({ type: 'product', primaryProductId: 'kitkat' });
    expect(resolve('kit-kat').primaryProductId).toBe('kitkat');
  });
  it('Dr Pepper surfaces the diet variant separately', () => {
    const i = resolve('Dr Pepper');
    expect(i).toMatchObject({ type: 'family', primaryProductId: 'dr-pepper', variants: ['Diet Dr. Pepper'] });
    const results = machinesFor(i, vendingMachines);
    expect(results.filter(r => r.exact).every(r => r.products.includes('Dr. Pepper'))).toBe(true);
    expect(results.filter(r => !r.exact).every(r => r.products.every(p => p === 'Diet Dr. Pepper'))).toBe(true);
  });
  it('Energy drink is category intent, distinct from a SKU', () => {
    const i = resolve('Energy drink');
    expect(i.type).toBe('category');
    expect(i.primaryProductId).toBeUndefined();
    expect(count('Energy drink')).toBe(29);
  });
  it('Hot Cheetos asks which variety instead of guessing', () => {
    const i = resolve('Hot Cheetos');
    expect(i.type).toBe('ambiguous');
    expect(i.candidates.map(c => c.value)).toEqual(['Cheetos Cheddar Jalapeno', 'Cheetos']);
    expect(count('Hot Cheetos')).toBe(0);
  });
  it('Perkins is a building lookup only', () => {
    expect(resolve('Perkins')).toMatchObject({ type: 'building', buildingIds: ['perkins-library'], label: 'Perkins Library' });
    expect(count('Perkins')).toBe(1);
  });
});

describe('variants and exactness (S02)', () => {
  it('an exact Diet Coke request is never fulfilled by Coke Zero', () => {
    expect(resolve('Diet Coke')).toMatchObject({ type: 'product', productIds: ['diet-coke'] });
    expect(productsAt('Diet Coke')).toEqual(new Set(['Diet Coke']));
    expect(productsAt('diet coca cola')).toEqual(new Set(['Diet Coke']));
  });
  it('broad "coke" discovers the Coca-Cola line with Coca Cola first', () => {
    expect(resolve('coke')).toMatchObject({ type: 'family', primaryProductId: 'coca-cola' });
    expect(productsAt('coke')).toEqual(new Set(['Coca Cola', 'Cherry Coca Cola', 'Diet Coke', 'Coke Zero']));
  });
  it('bbq spellings resolve to the catalog SKU "Lays Barbeque"', () => {
    for (const q of ['bbq lays', 'lays bbq', 'barbecue lays', 'Lays Barbecue', 'Lays Barbeque']) {
      expect([q, resolve(q).primaryProductId]).toEqual([q, 'lays-barbeque']);
    }
  });
  it('the old jalepeno misspelling resolves to the jalapeño SKU', () => {
    expect(resolve('cheetos cheddar & jalepeno').primaryProductId).toBe('cheetos-cheddar-jalapeno');
  });
  it('spicy doritos stays ambiguous between distinct flavors', () => {
    expect(resolve('spicy doritos').candidates.map(c => c.value)).toContain('Doritos Flamin Hot');
  });
  it('alias "as" rewrites behave exactly like the canonical query', () => {
    expect(resolve('mtn dew').productIds).toEqual(resolve('mountain dew').productIds);
    expect(resolve('mtn dew').aliasedFrom).toBe('mtn dew');
  });
  it('a brand word is a family with no invented primary', () => {
    expect(resolve('reeses')).toMatchObject({ type: 'family', primaryProductId: null, label: 'reeses' });
  });
});

describe('suggestion picks, stale names and unknowns', () => {
  it('an explicit suggestion id wins over text', () => {
    expect(resolve('anything', { pick: { type: 'product', id: 'celsius' } })).toMatchObject({ type: 'product', primaryProductId: 'celsius', source: 'suggestion' });
  });
  it('a stale pick (id no longer in the catalog) falls back to the text', () => {
    expect(resolve('Celsius', { pick: { type: 'product', id: 'retired-snack' } })).toMatchObject({ type: 'product', primaryProductId: 'celsius', source: 'exact' });
  });
  it('an alias to a product the catalog no longer carries is still that product, with no machines', () => {
    const tiny = [{ id: 1, name: 'M', building: 'B', location: [36, -78.9], products: ['Water'] }];
    const i = resolveIntent('purple doritos', tiny);
    expect(i).toMatchObject({ type: 'product', primaryProductId: 'doritos-spicy-sweet-chili' });
    expect(machinesFor(i, tiny)).toEqual([]);
  });
  it('an off-catalog product is unknown with no forced correction', () => {
    expect(resolve('Takis')).toMatchObject({ type: 'unknown', corrections: [] });
  });
  it('a typo offers corrections but does not apply them', () => {
    const i = resolve('Celsuis');
    expect(i.type).toBe('unknown');
    expect(i.corrections.map(c => c.value)).toContain('Celsius');
    expect(count('Celsuis')).toBe(0);
  });
  it('empty and whitespace queries are empty intent', () => {
    expect(resolve('   ').type).toBe('empty');
  });
  it('ambiguous building words return every matching building', () => {
    const i = resolve('wilson');
    expect(i.type).toBe('building');
    expect([...i.buildingIds].sort()).toEqual(['wilson-recreation-center', 'wilson-residence-hall']);
  });
  it('building aliases and machine nicknames resolve', () => {
    expect(resolve('wu')).toMatchObject({ type: 'building', buildingIds: ['broadhead-center'] });
    expect(resolve('Mary Lou')).toMatchObject({ type: 'building', machineIds: [6] });
  });
  it('stamps the matcher version', () => {
    expect(resolve('Celsius').matcherVersion).toBe(MATCHER_VERSION);
  });
});

describe('suggest (autocomplete over the catalog it is given)', () => {
  it('includes items only in a newer live catalog and drops removed ones', () => {
    const live = [{ id: 999, name: 'New', building: 'Test Hall', location: [36, -78.94], products: ['Zzyzx Test Snack'] }];
    expect(suggest('zzyzx', live).map(s => s.value)).toEqual(['Zzyzx Test Snack']);
    expect(suggest('celsius', live)).toEqual([]);
  });
  it('carries stable ids and surfaces alias targets', () => {
    expect(suggest('purple doritos', vendingMachines)[0]).toEqual({ type: 'product', id: 'doritos-spicy-sweet-chili', value: 'Doritos Spicy Sweet Chili', alias: 'purple doritos' });
    expect(suggest('bc', vendingMachines)[0]).toMatchObject({ type: 'building', id: 'bryan-center' });
  });
  it('ignores one-character input', () => {
    expect(suggest('c', vendingMachines)).toEqual([]);
  });
});

describe('pick provenance (S02: log the accepted correction)', () => {
  it('keeps how the student chose, defaulting to suggestion', async () => {
    const { vendingMachines } = await import('../src/data/vendingMachines.js');
    const via = (v) => resolveIntent('x', vendingMachines, { pick: { type: 'product', id: 'celsius', via: v } }).source;
    expect([via('correction'), via('clarification'), via('popular'), via(undefined), via('made-up')]).toEqual(['correction', 'clarification', 'popular', 'suggestion', 'suggestion']);
  });
});

describe('recorded intent vocabulary', () => {
  it('every type and source the matcher emits is in the closed sets /api/track and the database accept', () => {
    const names = [...new Set(vendingMachines.flatMap(m => [...m.products, m.building, m.name]))];
    const queries = [...names, ...LEGACY_ALIAS_KEYS, 'energy drink', 'chips', 'xyzzy', '', 'kit kat', 'perkins', 'wu'];
    for (const q of queries) {
      const i = resolveIntent(q, vendingMachines);
      expect(INTENT_TYPES).toContain(i.type);
      if (i.source !== undefined) expect([q, INTENT_SOURCES.includes(i.source)]).toEqual([q, true]);
    }
  });
});

