// C04: one deterministic answer to "is it there right now?" for one product at one machine, used by search,
// map, machine detail and analytics. The clock is injected and the windows are configuration: they are pilot
// hypotheses to calibrate, not facts.
//
// Resolution order (spec §08): drop undone, superseded, unmoderated and future evidence; keep what is still
// within its lifetime; a newer verified check clears older reports; a later contradicting report reopens
// uncertainty; if nothing current remains, fall back to the known assortment ("previously seen") or unknown.
// An assortment/planogram is never evidence and can't clear a stockout.

import { productId } from './matcher.js';
import { CAMPUS_TZ } from './hours.js';

const HOUR = 3600_000;
export const STOCK_DEFAULTS = {
  studentSightingMs: 4 * HOUR,
  studentSoldOutMs: 2 * HOUR,
  verifiedIntervalMs: 24 * HOUR, // expected operator update interval…
  verifiedGraceMs: 2 * HOUR,     // …plus the agreed grace period
  countsVerified: false,         // show "N remaining" only once count semantics are confirmed with the operator
  // A page's clock ticks once a minute and phones drift, so evidence this far "ahead" is current, not future.
  // Same bound as the database's observed_at check (received_at + 5 minutes).
  clockSkewMs: 5 * 60_000,
};

const VERIFIED = new Set(['operator', 'import', 'field_audit']);
const t = (v) => (v == null ? null : new Date(v).getTime());

// +1 = in stock, -1 = out, 0 = not stock evidence (not_carried, price, machine-level kinds).
function polarity(e) {
  if (e.kind === 'sighting' || e.kind === 'refill') return 1;
  if (e.kind === 'sold_out') return -1;
  if (e.kind === 'count') return e.remaining_count === 0 ? -1 : 1;
  return 0;
}

function lifetimeMs(e, cfg) {
  if (VERIFIED.has(e.source)) return cfg.verifiedIntervalMs + cfg.verifiedGraceMs;
  return polarity(e) > 0 ? cfg.studentSightingMs : cfg.studentSoldOutMs;
}

function expiryOf(e, cfg) {
  const byRule = t(e.observed_at) + lifetimeMs(e, cfg);
  return e.expires_at ? Math.min(byRule, t(e.expires_at)) : byRule;
}

/**
 * @param {Array<{kind, source, observed_at, expires_at?, remaining_count?, moderation_state?, superseded_by?,
 *                undone?, session?}>} evidence  all observations for ONE machine + product
 * @param {{ now: Date|number|string, config?: object }} opts
 * @returns {{ state: 'unknown'|'previously_seen'|'available'|'sold_out'|'conflict', reason: string,
 *             asOf: string|null, expiresAt: string|null, count: number|null, reports: number, review: boolean }}
 */
export function resolveStock(evidence = [], { now, config } = {}) {
  const cfg = { ...STOCK_DEFAULTS, ...config };
  const nowMs = t(now);
  if (!Number.isFinite(nowMs)) throw new Error('resolveStock needs an explicit clock (now)');

  const valid = evidence.filter(e =>
    (e.moderation_state ?? 'accepted') === 'accepted' && !e.superseded_by && !e.undone &&
    (e.observed_at == null || t(e.observed_at) <= nowMs + cfg.clockSkewMs));
  const review = valid.some(e => e.kind === 'not_carried' && e.source === 'student');

  const dated = valid.filter(e => e.observed_at != null && polarity(e) !== 0);
  const current = dated.filter(e => expiryOf(e, cfg) > nowMs);

  // A newer verified check clears everything older than it; later reports still count.
  const latestVerified = current.filter(e => VERIFIED.has(e.source))
    .sort((a, b) => t(b.observed_at) - t(a.observed_at))[0];
  const considered = latestVerified
    ? current.filter(e => e === latestVerified || (!VERIFIED.has(e.source) && t(e.observed_at) > t(latestVerified.observed_at)))
    : current;

  if (considered.length === 0) {
    // Only stale evidence (or a backfilled entry with unknown time) remains: fall back to the assortment.
    const seen = valid.filter(e => polarity(e) > 0);
    if (seen.length === 0) return out('unknown', 'no_evidence');
    const lastDated = seen.map(e => t(e.observed_at)).filter(Number.isFinite).sort((a, b) => b - a)[0];
    return out('previously_seen', 'old_evidence', lastDated ?? null);
  }

  const newest = considered.reduce((a, b) => (t(b.observed_at) > t(a.observed_at) ? b : a));
  const asOf = t(newest.observed_at);
  const expiresAt = Math.min(...considered.map(e => expiryOf(e, cfg)));
  const signs = new Set(considered.map(polarity));
  const reports = new Set(considered.filter(e => !VERIFIED.has(e.source) && polarity(e) > 0).map(e => e.session ?? e)).size;

  if (signs.size > 1) return out('conflict', 'reports_disagree', asOf, expiresAt, { review: true });

  const state = signs.has(1) ? 'available' : 'sold_out';
  const reason = VERIFIED.has(newest.source)
    ? (newest.source === 'field_audit' ? 'field_check' : newest.kind === 'refill' ? 'operator_refill' : 'operator_count')
    : 'student_report';
  const count = cfg.countsVerified && considered.length === 1 && newest.kind === 'count' ? newest.remaining_count : null;
  return out(state, reason, asOf, expiresAt, { count, reports });

  function out(state, reason, asOfMs = null, expiresMs = null, extra = {}) {
    return {
      state, reason,
      asOf: asOfMs == null ? null : new Date(asOfMs).toISOString(),
      expiresAt: expiresMs == null ? null : new Date(expiresMs).toISOString(),
      count: null, reports: 0, review, ...extra,
    };
  }
}

// Stock for one product at one machine: live evidence first, then the assortment. A listed product with no
// current evidence is "previously seen"; one whose assortment state is unknown stays unknown.
export function itemStock(machine, productName, now) {
  const slug = productId(productName);
  const s = resolveStock(machine?.evidence?.[slug] || [], { now });
  if (s.state !== 'unknown' || !(machine?.products || []).includes(productName)) return s;
  return machine.stock?.[slug]?.state === 'unknown' ? s : { ...s, state: 'previously_seen', reason: 'assortment' };
}

// Ranking: credible options first, a reported stockout last (spec §08: "rank below credible alternatives").
export const STOCK_RANK = { available: 0, previously_seen: 1, unknown: 1, conflict: 2, sold_out: 3 };
// The state a result showed for its best matching product (what the card said before a trip), or null.
export const shownState = (stock) => Object.values(stock || {}).map(s => s.state)
  .sort((a, b) => STOCK_RANK[a] - STOCK_RANK[b])[0] || null;

// The date behind a machine's usual item list (Q03): its last in-person field check, which records each product.
// Shown on every card, so the list stays dated when live labels are off or failing.
export function assortmentLabel(verifiedAt, now) {
  const at = verifiedAt ? new Date(verifiedAt) : null;
  if (!at || Number.isNaN(at.getTime())) return 'Item list not checked in person yet';
  const year = (d) => new Intl.DateTimeFormat('en-US', { timeZone: CAMPUS_TZ, year: 'numeric' }).format(d);
  const opts = { timeZone: CAMPUS_TZ, month: 'short', day: 'numeric' };
  if (year(at) !== year(new Date(t(now)))) opts.year = 'numeric';
  return `Item list checked in person ${new Intl.DateTimeFormat('en-US', opts).format(at)}`;
}

// Student-facing wording (spec §08 table). now is injected so labels re-evaluate before display.
export function stockLabel(s, now) {
  const ago = (iso) => {
    const min = Math.max(0, Math.round((t(now) - t(iso)) / 60000));
    if (min === 0) return 'just now';
    if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
    const h = Math.round(min / 60);
    return `${h} hour${h === 1 ? '' : 's'} ago`;
  };
  switch (s.state) {
    case 'available':
      if (s.reason === 'student_report') return s.reports >= 2 ? `Reported twice, last ${ago(s.asOf)}` : `Reported available ${ago(s.asOf)}`;
      if (s.count != null) return `Operator reported ${s.count} remaining, ${ago(s.asOf)}`;
      return s.reason === 'field_check' ? `Checked in person ${ago(s.asOf)}` : `Operator confirmed ${ago(s.asOf)}`;
    case 'sold_out': return `Reported sold out ${ago(s.asOf)}`;
    case 'conflict': return 'Recent reports disagree';
    case 'previously_seen': return 'Previously seen here. Current stock unknown';
    default: return 'Current stock unknown';
  }
}
