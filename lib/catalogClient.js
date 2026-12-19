// Which catalog the browser should show, decided in one place for the student app, /request and
// the operator views (spec §03 "Fallback check").
//   • A live answer wins, even when empty: a valid empty list never repopulates retired machines.
//   • A failed or unconfigured read may use the bundled Duke survey, explicitly dated, and only on a
//     deployment whose scope is Duke (NEXT_PUBLIC_FALLBACK_CATALOG, default 'duke'). Any other org
//     sets it to 'none' and gets an empty catalog plus an error state instead of Duke data.
import { vendingMachines } from '../src/data/vendingMachines.js';

export const FALLBACK_CATALOG = {
  scope: 'duke',
  // Last real assortment update to src/data/vendingMachines.js (commit 73128be). This is when the
  // file changed, not when anyone looked at a machine: observation times are unknown.
  assortmentUpdated: '2026-02-24',
  machines: vendingMachines,
};

export const fallbackAllowed = (setting = process.env.NEXT_PUBLIC_FALLBACK_CATALOG) =>
  (setting || 'duke') === FALLBACK_CATALOG.scope;

/**
 * @param {{ ok: boolean, body: any } | null} outcome  the /api/machines response (null = network failure)
 * @param {{ allowFallback?: boolean }} [opts]
 * @returns {{ machines: Array, source: 'live'|'fallback'|'unavailable', reason?: string, asOf?: string }}
 */
export function chooseCatalog(outcome, { allowFallback = fallbackAllowed() } = {}) {
  if (outcome?.ok && outcome.body?.source === 'live' && Array.isArray(outcome.body.machines)) {
    return { machines: outcome.body.machines, source: 'live', popular: Array.isArray(outcome.body.popular) ? outcome.body.popular : [] };
  }
  const reason = outcome?.body?.source === 'unconfigured' ? 'unconfigured' : 'error';
  if (!allowFallback) return { machines: [], source: 'unavailable', reason };
  return { machines: FALLBACK_CATALOG.machines, source: 'fallback', reason, asOf: FALLBACK_CATALOG.assortmentUpdated };
}

// What to render before the request returns.
export const initialCatalog = (allowFallback = fallbackAllowed()) =>
  allowFallback
    ? { machines: FALLBACK_CATALOG.machines, source: 'loading', asOf: FALLBACK_CATALOG.assortmentUpdated }
    : { machines: [], source: 'loading' };

export async function loadCatalog(fetchImpl = fetch) {
  try {
    // no-cache: the browser must ask every time. The response carries stock evidence, and Chrome otherwise serves
    // a stale copy for the whole stale-while-revalidate window. The CDN's short cache still applies.
    const res = await fetchImpl('/api/machines', { cache: 'no-cache' });
    const body = await res.json().catch(() => null);
    return chooseCatalog({ ok: res.ok, body });
  } catch {
    return chooseCatalog(null);
  }
}

// Student-facing note when we're not showing the live catalog. null when nothing needs saying.
export function catalogNotice(catalog) {
  if (catalog.source === 'fallback') {
    const when = new Date(`${catalog.asOf}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
    return `Live catalog unavailable. Showing the saved campus survey (last updated ${when}). Current stock unknown.`;
  }
  if (catalog.source === 'unavailable') return 'The machine list is unavailable right now. Please try again shortly.';
  return null;
}
