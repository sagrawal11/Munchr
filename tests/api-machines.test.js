// /api/machines must tell the client which of three states it is in (spec §03 fallback check).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchMachinesFromDb = vi.fn();
vi.mock('../lib/catalog', () => ({ fetchMachinesFromDb: (...a) => fetchMachinesFromDb(...a) }));
const { GET } = await import('../app/api/machines/route.js');

beforeEach(() => fetchMachinesFromDb.mockReset());

describe('GET /api/machines', () => {
  it('live (including empty) → 200 source live, cacheable', async () => {
    fetchMachinesFromDb.mockResolvedValue({ status: 'ok', machines: [], popular: ['celsius'] });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ source: 'live', machines: [], popular: ['celsius'] });
    expect(res.headers.get('Cache-Control')).toContain('s-maxage');
  });
  it('unconfigured → 200 source unconfigured', async () => {
    fetchMachinesFromDb.mockResolvedValue({ status: 'unconfigured' });
    expect(await (await GET()).json()).toEqual({ source: 'unconfigured', machines: null });
  });
  it('error → 503, not cached', async () => {
    fetchMachinesFromDb.mockResolvedValue({ status: 'error' });
    const res = await GET();
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});
