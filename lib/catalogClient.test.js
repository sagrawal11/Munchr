import { describe, it, expect } from 'vitest';
import { chooseCatalog, loadCatalog, catalogNotice, initialCatalog, fallbackAllowed, FALLBACK_CATALOG } from './catalogClient.js';

const live = (machines) => ({ ok: true, body: { source: 'live', machines } });

describe('chooseCatalog', () => {
  it('uses a live catalog', () => {
    const c = chooseCatalog(live([{ id: 1 }]), { allowFallback: true });
    expect(c).toEqual({ machines: [{ id: 1 }], source: 'live', popular: [] });
  });
  it('keeps a valid EMPTY live catalog empty (retired machines never come back)', () => {
    expect(chooseCatalog(live([]), { allowFallback: true })).toEqual({ machines: [], source: 'live', popular: [] });
    expect(chooseCatalog({ ok: true, body: { source: 'live', machines: [], popular: ['celsius'] } }).popular).toEqual(['celsius']);
  });
  it('falls back to the dated survey on a failed read', () => {
    const c = chooseCatalog({ ok: false, body: { source: 'error', machines: null } }, { allowFallback: true });
    expect(c).toMatchObject({ source: 'fallback', reason: 'error', asOf: '2026-02-24' });
    expect(c.machines).toBe(FALLBACK_CATALOG.machines);
  });
  it('distinguishes an unconfigured deployment and a network failure', () => {
    expect(chooseCatalog({ ok: true, body: { source: 'unconfigured', machines: null } }, { allowFallback: true }).reason).toBe('unconfigured');
    expect(chooseCatalog(null, { allowFallback: true }).reason).toBe('error');
  });
  it('never shows Duke data where the fallback is out of scope', () => {
    expect(chooseCatalog(null, { allowFallback: false })).toEqual({ machines: [], source: 'unavailable', reason: 'error' });
    expect(initialCatalog(false).machines).toEqual([]);
    expect(fallbackAllowed('none')).toBe(false);
    expect(fallbackAllowed(undefined)).toBe(true);
  });
});

describe('loadCatalog', () => {
  it("never reuses the browser's stale copy: stock evidence must be the server's (or CDN's) current answer", async () => {
    const calls = [];
    await loadCatalog((url, init) => { calls.push([url, init]); return Promise.resolve({ ok: true, json: () => Promise.resolve({ source: 'live', machines: [] }) }); });
    expect(calls).toEqual([['/api/machines', { cache: 'no-cache' }]]);
  });

  it('treats a thrown fetch as a failed read', async () => {
    const c = await loadCatalog(() => Promise.reject(new Error('offline')));
    expect(['fallback', 'unavailable']).toContain(c.source);
    expect(c.reason).toBe('error');
  });
  it('treats a 503 with a non-JSON body as a failed read', async () => {
    const c = await loadCatalog(() => Promise.resolve({ ok: false, json: () => Promise.reject(new Error('html')) }));
    expect(c.reason).toBe('error');
  });
});

describe('catalogNotice', () => {
  it('says nothing for live data and dates the fallback in Duke time', () => {
    expect(catalogNotice({ source: 'live' })).toBeNull();
    expect(catalogNotice({ source: 'fallback', asOf: '2026-02-24' })).toContain('Feb 24, 2026');
    expect(catalogNotice({ source: 'fallback', asOf: '2026-02-24' })).toContain('Current stock unknown');
  });
});
