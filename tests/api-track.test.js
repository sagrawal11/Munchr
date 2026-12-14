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
