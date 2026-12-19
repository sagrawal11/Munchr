// O01: what an operator view shows (one state at a time) and the scope it carries in its URL.

export const PERIOD_DAYS = [7, 14, 30];
// Data read this long ago gets a refresh prompt: a tab left open overnight shouldn't pass for today.
export const STALE_MS = 15 * 60 * 1000;
const DENIED = new Set(['42501', 'PGRST301']); // no privilege; expired or invalid sign-in

// org: resolveOperatorOrg's result (null while it resolves). error, incomplete: fetchReportEvents'. empty: the
// view's own test of "nothing in this period". fetchedAt: when the data arrived.
export function viewState({ org, loading, error, data, incomplete, empty, fetchedAt, now = Date.now() }) {
  if (org?.status === 'none' || DENIED.has(error?.code)) return 'denied';
  if (org?.status === 'error') return 'error';
  if (!org || loading) return 'loading';
  if (incomplete) return 'partial';
  if (error || !data) return 'error';
  if (empty) return 'empty';
  return now - fetchedAt > STALE_MS ? 'stale' : 'ready';
}

export function readScope(params, fallbackDays) {
  const days = Number(params.get('days'));
  return { days: PERIOD_DAYS.includes(days) ? days : fallbackDays, building: params.get('building') || 'all' };
}

export function scopeHref(path, { days, building } = {}) {
  const p = new URLSearchParams();
  if (days) p.set('days', days);
  if (building && building !== 'all') p.set('building', building);
  const q = p.toString();
  return q ? `${path}?${q}` : path;
}
