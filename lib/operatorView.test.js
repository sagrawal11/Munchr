// O01: every operator view shows one state at a time, and its scope survives a link or a reload.
import { describe, it, expect } from 'vitest';
import { viewState, STALE_MS, readScope, scopeHref } from './operatorView.js';

describe('viewState', () => {
  const ok = { org: { status: 'ok', orgId: 1 }, data: { searches: 3 }, fetchedAt: 1000, now: 2000 };

  it('puts permission first, then loading, then a failed read', () => {
    expect(viewState({ ...ok, org: { status: 'none' } })).toBe('denied');
    expect(viewState({ ...ok, error: { code: '42501' } })).toBe('denied');
    expect(viewState({ ...ok, org: { status: 'error' } })).toBe('error');
    expect(viewState({ ...ok, org: null })).toBe('loading');
    expect(viewState({ ...ok, loading: true })).toBe('loading');
    expect(viewState({ ...ok, data: null, error: { code: '57014' } })).toBe('error');
  });

  it('reads a database without org isolation as allowed (before the tenant cutover)', () => {
    expect(viewState({ ...ok, org: { status: 'legacy' } })).toBe('ready');
  });

  it('says partial when some pages failed, even if what came back is empty', () => {
    expect(viewState({ ...ok, incomplete: true, error: { code: '57014' } })).toBe('partial');
    expect(viewState({ ...ok, incomplete: true, empty: true })).toBe('partial');
  });

  it('tells an empty period apart from a stale one', () => {
    expect(viewState({ ...ok, empty: true })).toBe('empty');
    expect(viewState({ ...ok, now: ok.fetchedAt + STALE_MS })).toBe('ready');
    expect(viewState({ ...ok, now: ok.fetchedAt + STALE_MS + 1 })).toBe('stale');
  });
});

describe('scope in the URL', () => {
  const q = (s) => new URLSearchParams(s);

  it('reads a known period and a building, and falls back otherwise', () => {
    expect(readScope(q('?days=7&building=Wilkinson'), 14)).toEqual({ days: 7, building: 'Wilkinson' });
    expect(readScope(q('?days=9000'), 14)).toEqual({ days: 14, building: 'all' });
    expect(readScope(q(''), 30)).toEqual({ days: 30, building: 'all' });
  });

  it('writes only what the target view uses, and round-trips', () => {
    expect(scopeHref('/operator/report', { days: 7, building: 'Perkins & Bostock' })).toBe('/operator/report?days=7&building=Perkins+%26+Bostock');
    expect(scopeHref('/operator', { days: 30, building: 'all' })).toBe('/operator?days=30');
    expect(scopeHref('/operator/health', {})).toBe('/operator/health');
    const back = scopeHref('/operator/report', { days: 14, building: 'Perkins & Bostock' }).split('?')[1];
    expect(readScope(q(back), 30)).toEqual({ days: 14, building: 'Perkins & Bostock' });
  });
});
