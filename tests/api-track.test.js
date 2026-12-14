// /api/track keeps location failures to a closed set of outcomes (B06) and never stores free text there.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const insert = vi.fn(() => Promise.resolve({ error: null }));
vi.mock('../lib/supabase', () => ({ createServerClient: () => ({ from: () => ({ insert }) }) }));
const { POST } = await import('../app/api/track/route.js');

const post = (body) => POST(new Request('http://localhost/api/track', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' }, body: JSON.stringify(body),
}));

beforeEach(() => insert.mockClear());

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
    insert.mockResolvedValueOnce({ error: { code: 'PGRST204' } });
    const res = await post(search);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[1][0]).not.toHaveProperty('intent_type');
    expect(insert.mock.calls[1][0]).toMatchObject({ query: 'coke', product_id: 'coca-cola' });
    expect(res.status).toBeLessThan(300);
  });
});

