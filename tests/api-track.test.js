// /api/track keeps location failures to a closed set of outcomes (B06) and never stores free text there.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const insert = vi.fn(() => Promise.resolve({ error: null }));
// One spy for both writes, so calls[0] is the first write attempt whichever method it used.
vi.mock('../lib/supabase', () => ({ createServerClient: () => ({ from: () => ({ insert, upsert: insert }) }) }));
const { POST } = await import('../app/api/track/route.js');

const post = (body) => POST(new Request('http://localhost/api/track', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' }, body: JSON.stringify(body),
}));

beforeEach(() => { insert.mockReset(); insert.mockImplementation(() => Promise.resolve({ error: null })); });
// A database without some columns: any write naming one fails the way PostgREST does.
const lacks = (...cols) => insert.mockImplementation((row) => Promise.resolve({ error: cols.some(c => c in row) ? { code: 'PGRST204' } : null }));

describe('POST /api/track location outcomes', () => {
  it('stores a known outcome', async () => {
    await post({ event_type: 'location_permission_denied', session_id: 's', query: 'timeout' });
    expect(insert.mock.calls[0][0].query).toBe('timeout');
  });
  it('replaces anything else with unknown', async () => {
    await post({ event_type: 'location_permission_denied', session_id: 's', query: 'lat 36.0, my dorm room' });
    expect(insert.mock.calls[0][0].query).toBe('unknown');
  });
});

describe('POST /api/track search intent (S03)', () => {
  const search = { event_type: 'search_performed', session_id: 's', query: 'coke', result_count: 3,
    intent_type: 'family', intent_source: 'alias', intent_ids: 'coca-cola,diet-coke', product_id: 'coca-cola', matcher_version: 'm2-2026-12-13' };

  it('stores valid intent fields', async () => {
    await post(search);
    expect(insert.mock.calls[0][0]).toMatchObject({ intent_type: 'family', intent_source: 'alias', intent_ids: 'coca-cola,diet-coke', product_id: 'coca-cola', matcher_version: 'm2-2026-12-13' });
  });

  it('nulls anything outside the closed sets or id patterns', async () => {
    await post({ ...search, intent_type: 'guess', intent_source: 'gut', intent_ids: 'Diet Coke; my dorm', product_id: 'Diet Coke', matcher_version: 'v 1' });
    expect(insert.mock.calls[0][0]).toMatchObject({ intent_type: null, intent_source: null, intent_ids: null, product_id: null, matcher_version: null });
  });

  it('keeps the event if the database predates the intent columns', async () => {
    lacks('intent_type', 'origin_building');
    const res = await post(search);
    expect(insert).toHaveBeenCalledTimes(5); // as is, then without each newer column group in turn
    expect(insert.mock.calls[4][0]).not.toHaveProperty('intent_type');
    expect(insert.mock.calls[4][0]).toMatchObject({ query: 'coke', product_id: 'coca-cola' });
    expect(res.status).toBeLessThan(300);
  });

  it('keeps the v2 fields when only the origin column is missing (B07)', async () => {
    lacks('origin_building');
    const res = await post({ ...search, schema_version: 2, origin_building: 'Wilkinson Building' });
    expect(insert).toHaveBeenCalledTimes(4);
    expect(insert.mock.calls[3][0]).not.toHaveProperty('origin_building');
    expect(insert.mock.calls[3][0]).toMatchObject({ schema_version: 2, intent_type: 'family' });
    expect(res.status).toBeLessThan(300);
  });

  it('keeps the origin when only the local gap column is missing, and stores only known gap reasons (E04)', async () => {
    lacks('local_gap');
    await post({ ...search, origin_building: 'Wilkinson Building', local_gap: 'distance' });
    expect(insert.mock.calls[2][0]).toMatchObject({ origin_building: 'Wilkinson Building' });
    expect(insert.mock.calls[2][0]).not.toHaveProperty('local_gap');
    insert.mockReset(); insert.mockImplementation(() => Promise.resolve({ error: null }));
    await post({ ...search, local_gap: 'distance' });
    await post({ ...search, local_gap: 'far away from Perkins' });
    expect(insert.mock.calls.map(c => c[0].local_gap)).toEqual(['distance', null]);
  });

  it('stores only known shown states, and keeps the rest of a click when the column is missing (E04)', async () => {
    await post({ event_type: 'directions_clicked', session_id: 's', machine_id: '4', shown_state: 'available' });
    await post({ event_type: 'directions_clicked', session_id: 's', machine_id: '4', shown_state: 'probably there' });
    expect(insert.mock.calls.map(c => c[0].shown_state)).toEqual(['available', null]);
    insert.mockReset();
    lacks('shown_state');
    await post({ event_type: 'directions_clicked', session_id: 's', machine_id: '4', shown_state: 'available', schema_version: 2 });
    expect(insert.mock.calls[1][0]).toMatchObject({ machine_id: '4', schema_version: 2 });
    expect(insert.mock.calls[1][0]).not.toHaveProperty('shown_state');
  });

  it('stores where the person said they were, apart from the first result (B07)', async () => {
    await post({ ...search, building_id: 'French Family Science Center', origin_building: 'Wilkinson Building' });
    expect(insert.mock.calls[0][0]).toMatchObject({ building_id: 'French Family Science Center', origin_building: 'Wilkinson Building' });
  });
});

describe('event contract v2 (E01–E03)', () => {
  const ID = '6f1c2b1e-8a4d-4c3e-9b2a-1d2e3f4a5b6c';
  it('stores a retried event once: upsert on event_id, ignoring duplicates', async () => {
    await post({ event_type: 'directions_clicked', session_id: 's', event_id: ID, schema_version: 2 });
    expect(insert.mock.calls[0][1]).toEqual({ onConflict: 'event_id', ignoreDuplicates: true });
    expect(insert.mock.calls[0][0]).toMatchObject({ event_id: ID, schema_version: 2, is_test: false });
  });

  it('keeps link fields that validate and nulls the rest', async () => {
    await post({ event_type: 'machine_clicked', session_id: 's', search_id: ID, result_rank: 3, distance_band: '100_250m',
      eligible_count: 4, campaign: 'fall-flyer', placement: 'wilkinson_2f', landing_route: '/request', is_test: true });
    expect(insert.mock.calls[0][0]).toMatchObject({ search_id: ID, result_rank: 3, distance_band: '100_250m', eligible_count: 4,
      campaign: 'fall-flyer', placement: 'wilkinson_2f', landing_route: '/request', is_test: true });
    insert.mockClear();
    await post({ event_type: 'machine_clicked', session_id: 's', event_id: 'not-a-uuid', search_id: '1; drop', result_rank: 0,
      distance_band: '36.0012,-78.9381', eligible_count: -1, campaign: 'Has Spaces', landing_route: 'https://evil.example/',
      is_test: 'yes', schema_version: 2.5 });
    expect(insert.mock.calls[0][0]).toMatchObject({ event_id: null, search_id: null, result_rank: null, distance_band: null,
      eligible_count: null, campaign: null, landing_route: null, is_test: false, schema_version: null });
  });

  it('a database without the v2 columns still gets the event in the original shape', async () => {
    lacks('search_id', 'origin_building');
    const res = await post({ event_type: 'directions_clicked', session_id: 's', event_id: ID, search_id: ID, machine_id: '4' });
    expect(res.status).toBe(200);
    expect(insert).toHaveBeenCalledTimes(5);
    expect(insert.mock.calls[4][0]).not.toHaveProperty('search_id');
    expect(insert.mock.calls[4][0]).toMatchObject({ machine_id: '4' });
  });
});

describe('requests and reports only arrive with a receipt (B05, C02)', () => {
  it('refuses product_requested and availability_reported posted straight to /api/track', async () => {
    for (const event_type of ['product_requested', 'availability_reported']) {
      expect((await post({ event_type, session_id: 's', query: 'Takis' })).status).toBe(400);
    }
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('C01 follow-up events', () => {
  it('accepts prompt shown, dismissed and alternative chosen, linked to the search', async () => {
    const search_id = '6f1c2b1e-8a4d-4c3e-9b2a-1d2e3f4a5b6c';
    for (const event_type of ['outcome_prompt_shown', 'outcome_prompt_dismissed', 'alternative_selected']) {
      insert.mockClear();
      expect((await post({ event_type, session_id: 's', machine_id: '4', search_id })).status).toBe(200);
      expect(insert.mock.calls[0][0]).toMatchObject({ event_type, machine_id: '4', search_id });
    }
  });
});


describe('H03 distance bands', () => {
  it('stores feet bands, still accepts the older metre bands from cached pages, and refuses anything else', async () => {
    for (const [sent, stored] of [['500_1000ft', '500_1000ft'], ['500m_1km', '500m_1km'], ['312ft', null]]) {
      insert.mockClear();
      await post({ event_type: 'directions_clicked', session_id: 's', machine_id: '4', distance_band: sent });
      expect(insert.mock.calls[0][0].distance_band).toBe(stored);
    }
  });

  it('keeps the event without its band when the database predates the feet bands', async () => {
    insert.mockImplementation((row) => Promise.resolve({ error: row.distance_band?.endsWith('ft') ? { code: '23514' } : null }));
    const res = await post({ event_type: 'directions_clicked', session_id: 's', machine_id: '4', distance_band: '250_500ft' });
    expect(res.status).toBe(200);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[1][0]).toMatchObject({ machine_id: '4', distance_band: null });
  });
});

describe('H02 alternatives', () => {
  it('stores each offered alternative and the one chosen, with its product, place and display rank', async () => {
    const search_id = '6f1c2b1e-8a4d-4c3e-9b2a-1d2e3f4a5b6c';
    for (const event_type of ['alternative_shown', 'alternative_selected']) {
      insert.mockClear();
      const body = { event_type, session_id: 's', search_id, query: 'Monster', product_id: 'monster', machine_id: '57', building_id: 'Fitzpatrick Center', result_rank: 2, distance_band: '250_500m' };
      expect((await post(body)).status).toBe(200);
      expect(insert.mock.calls[0][0]).toMatchObject({ event_type, query: 'Monster', product_id: 'monster', machine_id: '57', result_rank: 2, distance_band: '250_500m', search_id });
    }
  });
});
