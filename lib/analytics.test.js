import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { track, trackEvent, locationOutcome, distanceBand, trackAppOpenedOnce, DISTANCE_BANDS } from './analytics.js';

// analytics.js reads window/sessionStorage/crypto/fetch as globals at call time,
// so we stub them per-test (node environment has none of these). vi.stubGlobal is
// required because some of these (e.g. crypto) are read-only getters in Node.
let lastBody;
let viewport;

beforeEach(() => {
  const store = {};
  viewport = { innerWidth: 1024 };
  vi.stubGlobal('window', viewport);
  vi.stubGlobal('sessionStorage', {
    getItem: k => store[k] ?? null,
    setItem: (k, v) => { store[k] = v; },
  });
  const kept = {};
  vi.stubGlobal('localStorage', {
    getItem: k => kept[k] ?? null,
    setItem: (k, v) => { kept[k] = v; },
    removeItem: k => { delete kept[k]; },
  });
  vi.stubGlobal('crypto', { randomUUID: () => 'uuid-123' });
  vi.stubGlobal('fetch', vi.fn((url, opts) => {
    lastBody = JSON.parse(opts.body);
    return Promise.resolve({ ok: true });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('track wrappers', () => {
  it('posts search_performed with building zone context', async () => {
    await track.search('celsius', 'celsius', 3, 'west', 'Bryan Center');
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/track', expect.objectContaining({ method: 'POST' }));
    expect(lastBody).toMatchObject({
      event_type: 'search_performed',
      query: 'celsius',
      normalized_query: 'celsius',
      result_count: 3,
      campus: 'west',
      building_id: 'Bryan Center',
      session_id: 'uuid-123',
      device_type: 'desktop',
    });
  });

  it('defaults building_id to null when omitted', async () => {
    await track.search('water', 'water', 5, 'both');
    expect(lastBody.building_id).toBeNull();
  });

  it('emits product_clicked with the product name', async () => {
    await track.productClicked('Doritos Nacho Cheese', 'east');
    expect(lastBody).toMatchObject({
      event_type: 'product_clicked',
      query: 'Doritos Nacho Cheese',
      campus: 'east',
    });
  });

  it('emits no_results_returned', async () => {
    await track.noResults('red bull', 'west');
    expect(lastBody).toMatchObject({ event_type: 'no_results_returned', query: 'red bull', campus: 'west' });
  });

  it('tags device_type as mobile on narrow viewports', async () => {
    globalThis.window.innerWidth = 500;
    await track.machineClicked('1', 'Bryan Center', 'west');
    expect(lastBody.device_type).toBe('mobile');
  });

  it('reuses one session id across events', async () => {
    await track.search('a', 'a', 1, 'both');
    const first = lastBody.session_id;
    await track.noResults('b', 'both');
    expect(lastBody.session_id).toBe(first);
  });
});

describe('H02 alternatives', () => {
  it('sends an offered alternative with its product, place and display rank', async () => {
    await track.alternativeShown('Monster', { id: 57, building: 'Fitzpatrick Center' }, 2, { search_id: 's1', distance_band: '250_500m' });
    expect(lastBody).toMatchObject({ event_type: 'alternative_shown', query: 'Monster', product_id: 'monster', machine_id: '57',
      building_id: 'Fitzpatrick Center', result_rank: 2, search_id: 's1', distance_band: '250_500m' });
  });
});

describe('B06 storage and location failures', () => {
  it('tracks with a per-page id when sessionStorage throws', async () => {
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('SecurityError'); }, setItem: () => {} });
    await expect(trackEvent('search_performed', { query: 'x' })).resolves.toMatchObject({ ok: true });
    expect(lastBody.session_id).toBe('uuid-123');
  });

  it('keeps a ?test=1 visit marked as test when storage is blocked (E03)', async () => {
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('SecurityError'); } });
    viewport.location = { search: '?src=machine_4&test=1', pathname: '/request' };
    await trackEvent('machine_clicked', { machine_id: '4' });
    expect(lastBody.is_test).toBe(true);
  });

  it('sends the original event shape while NEXT_PUBLIC_ANALYTICS_V2=0, still marking test traffic (Q02)', async () => {
    vi.stubEnv('NEXT_PUBLIC_ANALYTICS_V2', '0');
    viewport.location = { search: '?test=1', pathname: '/' };
    await track.search('celsius', 'celsius', 3, 'west', 'Bryan Center', null, { search_id: 'sid', eligible_count: 3, origin_building: 'Wilkinson', local_gap: 'none' });
    vi.unstubAllEnvs();
    expect(lastBody).toMatchObject({ event_type: 'search_performed', query: 'celsius', result_count: 3, building_id: 'Bryan Center', is_test: true });
    for (const k of ['event_id', 'schema_version', 'search_id', 'eligible_count', 'origin_building', 'local_gap']) expect(lastBody).not.toHaveProperty(k);
  });

  it('never rejects even when fetch throws synchronously', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', () => { throw new TypeError('blocked'); });
    const p = track.search('x', 'x', 1, 'both');
    await vi.runAllTimersAsync();
    await expect(p).resolves.toEqual({ ok: false, status: 0 });
    vi.useRealTimers();
  });

  it('labels timeout, unavailable, denied, unsupported and unknown separately', async () => {
    expect([1, 2, 3].map(code => locationOutcome({ code }))).toEqual(['denied', 'unavailable', 'timeout']);
    expect(locationOutcome('unsupported')).toBe('unsupported');
    expect(locationOutcome(new Error('?'))).toBe('unknown');
    await track.locationDenied('timeout');
    expect(lastBody).toMatchObject({ event_type: 'location_permission_denied', query: 'timeout' });
    await track.locationDenied('anything else');
    expect(lastBody.query).toBe('unknown');
  });
});

describe('S03 search events record what the search meant', () => {
  it('stores intent type, source, stable ids, primary product and matcher version', async () => {
    const { resolveIntent } = await import('./matcher.js');
    const { vendingMachines } = await import('../src/data/vendingMachines.js');
    await track.search('coke', 'coke', 12, 'east', 'Pegram', resolveIntent('coke', vendingMachines));
    expect(lastBody).toMatchObject({
      intent_type: 'family', intent_source: 'alias', product_id: 'coca-cola', matcher_version: expect.stringMatching(/^m\d/),
    });
    expect(lastBody.intent_ids.split(',')).toEqual(expect.arrayContaining(['coca-cola', 'diet-coke', 'coke-zero']));

    await track.noResults('hot cheetos', 'both', resolveIntent('hot cheetos', vendingMachines));
    expect(lastBody).toMatchObject({ event_type: 'no_results_returned', result_count: 0, intent_type: 'ambiguous', product_id: null });
    expect(lastBody.intent_ids).toBe('cheetos-cheddar-jalapeno,cheetos');
  });

  it('records an accepted correction as such', async () => {
    const { resolveIntent } = await import('./matcher.js');
    const { vendingMachines } = await import('../src/data/vendingMachines.js');
    const intent = resolveIntent('Celsius', vendingMachines, { pick: { type: 'product', id: 'celsius', via: 'correction' } });
    await track.search('Celsius', 'celsius', 9, 'both', null, intent);
    expect(lastBody).toMatchObject({ intent_type: 'product', intent_source: 'correction', intent_ids: 'celsius', product_id: 'celsius' });
  });
});

describe('event contract v2 (E01–E03)', () => {
  it('every event carries an event id, the schema version and the test flag', async () => {
    await trackEvent('directions_clicked', {});
    expect(lastBody).toMatchObject({ event_id: 'uuid-123', schema_version: 2, is_test: false });
  });

  it('retries a 5xx or network error once with the same body, and reports success', async () => {
    const bodies = [];
    let n = 0;
    vi.stubGlobal('fetch', vi.fn((url, opts) => { bodies.push(opts.body); return Promise.resolve(n++ ? { ok: true, status: 200 } : { ok: false, status: 503 }); }));
    await expect(trackEvent('product_requested', {}, { retryDelayMs: 0 })).resolves.toEqual({ ok: true, status: 200 });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);
  });

  it('does not retry a rejected (4xx) event and says it failed', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 429 })));
    await expect(trackEvent('product_requested', {}, { retryDelayMs: 0 })).resolves.toEqual({ ok: false, status: 429 });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('tags the browser as internal testing after ?test=1, until ?test=0', async () => {
    viewport.location = { search: '?test=1', pathname: '/' };
    await trackEvent('app_opened', {});
    viewport.location = { search: '', pathname: '/' };
    await trackEvent('search_performed', {});
    expect(lastBody.is_test).toBe(true);
    viewport.location = { search: '?test=0', pathname: '/' };
    await trackEvent('app_opened', {});
    expect(lastBody.is_test).toBe(false);
    viewport.location = { search: '', pathname: '/' };
    await trackEvent('search_performed', {});
    expect(lastBody.is_test).toBe(false);
  });

  it('turns a distance into a coarse band and never sends coordinates', () => {
    // H03: feet bands, each boundary in the band above it (250 ft is 250_500ft).
    const ft = (n) => n / 5280;
    expect([0, 249, 250, 499, 500, 999, 1000, 1999, 2000, 9000].map(n => distanceBand(ft(n)))).toEqual([
      'under_250ft', 'under_250ft', '250_500ft', '250_500ft', '500_1000ft', '500_1000ft', '1000_2000ft', '1000_2000ft', '2000ft_plus', '2000ft_plus']);
    expect(distanceBand(undefined)).toBeNull();
    expect(DISTANCE_BANDS).toEqual(['under_250ft', '250_500ft', '500_1000ft', '1000_2000ft', '2000ft_plus']);
  });
});

describe('trackAppOpenedOnce', () => {
  const open = (search, referrer = '', pathname = '/') => {
    viewport.location = { search, pathname };
    vi.stubGlobal('document', { referrer });
    return trackAppOpenedOnce();
  };
  it('fires once per tab across entry flows', async () => {
    await open('?src=qr&c=fall&p=wilkinson_2f');
    expect(lastBody).toMatchObject({ event_type: 'app_opened', query: 'qr', campaign: 'fall', placement: 'wilkinson_2f', landing_route: '/' });
    globalThis.fetch.mockClear();
    await open('?src=qr', '', '/request');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it('separates direct, untagged and unknown sources', async () => {
    await open('');
    expect(lastBody.query).toBe('direct');
    sessionStorage.setItem('munchr_opened', '');
    await open('', 'https://www.google.com/');
    expect(lastBody.query).toBe('untagged');
    sessionStorage.setItem('munchr_opened', '');
    await open('?src=<script>');
    expect(lastBody.query).toBe('unknown');
  });
});

// Promoted from tests/baseline-defects.test.js (B05): a failed write must not look like success.
describe('B05 /request acknowledges without a receipt', () => {
  it('trackEvent reports a 500 instead of resolving as if it succeeded', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 500 })));
    const result = await trackEvent('product_requested', { query: 'Takis' }, { retryDelayMs: 0 });
    expect(result).toEqual(expect.objectContaining({ ok: false }));
  });
});

