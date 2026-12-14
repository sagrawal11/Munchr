// C03: the reviewer queue. Pure: observation rows in, grouped items with flags out (lib/moderation.test.js).
// Windows are configuration, like the stock windows: pilot hypotheses to calibrate.

export const MODERATION_DEFAULTS = {
  lookbackMs: 7 * 24 * 3600_000, // how far back the queue loads
  contradictionMs: 2 * 3600_000, // opposite student answers this close together need a look
  burstWindowMs: 15 * 60_000,    // this many reports about one machine this fast are flagged
  burstCount: 5,                 // (it may be real, e.g. a machine that just emptied; a person decides)
};

const POSITIVE = new Set(['sighting', 'refill']);
const MACHINE_KINDS = new Set(['access', 'equipment', 'payment']);
const ms = (v) => new Date(v).getTime();
const live = (r) => r.moderation_state === 'accepted' && !r.superseded_by;
const open = (r, nowMs) => !r.expires_at || ms(r.expires_at) > nowMs;
// Kinds that stay in the queue until a person resolves them (expires them).
const needsDecision = (r) => r.kind === 'not_carried' || MACHINE_KINDS.has(r.kind);

/**
 * @param rows observations (student reports and anything held for review), any order
 * @returns items, the ones needing a decision first, then newest:
 *   { key, machineId, productId, kind, rows (newest first), flags: string[], needsReview }
 *   flags: pending | not_carried | machine_problem | contradiction | burst
 */
export function buildQueue(rows, { now, config } = {}) {
  const cfg = { ...MODERATION_DEFAULTS, ...config };
  const nowMs = ms(now);

  const groups = new Map();
  for (const r of rows) {
    const key = r.product_id != null ? `${r.machine_id}:p${r.product_id}` : `${r.machine_id}:${r.kind}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  // Bursts are per machine, across items: any window of burstWindowMs holding burstCount student reports.
  const times = new Map();
  for (const r of rows) {
    if (r.source !== 'student' || r.moderation_state === 'withdrawn') continue;
    if (!times.has(r.machine_id)) times.set(r.machine_id, []);
    times.get(r.machine_id).push(ms(r.received_at));
  }
  const bursting = new Set();
  for (const [machine, list] of times) {
    list.sort((a, b) => a - b);
    for (let i = 0; i + cfg.burstCount - 1 < list.length; i++) {
      if (list[i + cfg.burstCount - 1] - list[i] <= cfg.burstWindowMs) { bursting.add(machine); break; }
    }
  }

  const items = [...groups].map(([key, list]) => {
    list.sort((a, b) => ms(b.received_at) - ms(a.received_at));
    const flags = [];
    if (list.some(r => r.moderation_state === 'pending')) flags.push('pending');
    if (list.some(r => live(r) && r.kind === 'not_carried' && open(r, nowMs))) flags.push('not_carried');
    if (list.some(r => live(r) && MACHINE_KINDS.has(r.kind) && open(r, nowMs))) flags.push('machine_problem');
    const recent = list.filter(r => live(r) && r.source === 'student' && r.observed_at && nowMs - ms(r.observed_at) <= cfg.contradictionMs);
    if (recent.some(r => POSITIVE.has(r.kind)) && recent.some(r => r.kind === 'sold_out')) flags.push('contradiction');
    if (bursting.has(list[0].machine_id)) flags.push('burst');
    return {
      key, machineId: list[0].machine_id, productId: list[0].product_id ?? null, kind: list[0].kind,
      rows: list, flags, needsReview: flags.length > 0, latest: ms(list[0].received_at),
    };
  });
  return items.sort((a, b) => (b.needsReview - a.needsReview) || (b.latest - a.latest));
}

// What a reviewer can do to one row. Accept/reject flip moderation (reversible either way); resolve expires an
// open "doesn't carry it" or machine problem once it's dealt with. A row the student withdrew is theirs.
export function rowActions(r, now) {
  if (r.moderation_state === 'withdrawn') return [];
  const acts = [];
  if (r.moderation_state !== 'accepted') acts.push('accept');
  if (r.moderation_state !== 'rejected') acts.push('reject');
  if (r.moderation_state === 'accepted' && needsDecision(r) && open(r, ms(now))) acts.push('resolve');
  return acts;
}
