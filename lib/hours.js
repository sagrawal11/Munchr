// U02: machine hours in campus time. An operator types them in the field check as compact text; they're stored as
// JSON on machines.hours and checked against Duke local time (America/New_York), whatever the phone's zone.
//   "Mon-Fri 07:00-23:00; Sat 22:00-02:00; Sun closed; 2026-12-24 closed"   or   "24/7"
// Days not listed are closed. Unknown hours are null, never assumed.

export const CAMPUS_TZ = 'America/New_York';
// Exam periods noted beside demand comparisons (O02): { name, from, to } in campus dates, inclusive, copied from the
// registrar's published calendar. Empty until someone enters them, since a guessed date would mislabel a real change.
export const EXAM_PERIODS = [];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const ALWAYS = new Set(['24/7', '24h', '24 hours', 'always']);

const FULL = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const day = (s) => DAYS[FULL.findIndex(f => f === s.toLowerCase() || f.slice(0, 3) === s.toLowerCase())] || null;
const time = (s) => {
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2] || 0);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
};
const validDate = (s) => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`);
  return !!d && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s); // rejects 2026-13-01 and 2026-02-30
};

function ranges(text) {
  if (/^closed$/i.test(text.trim())) return [];
  const out = [];
  for (const part of text.split(',')) {
    const [a, b, extra] = part.split('-');
    const open = a && time(a), close = b && time(b);
    if (!open || !close || extra !== undefined || open === close) return null;
    out.push([open, close]);
  }
  return out;
}

function days(spec) {
  const out = [];
  for (const piece of spec.split(',')) {
    const [a, b, extra] = piece.split('-');
    const from = day(a || ''), to = b === undefined ? from : day(b);
    if (!from || !to || extra !== undefined) return null;
    for (let i = DAYS.indexOf(from); ; i = (i + 1) % 7) { out.push(DAYS[i]); if (DAYS[i] === to) break; }
  }
  return out;
}

/** @returns {{ ok: true, hours } | { ok: false, error: string }} */
export function parseHours(text) {
  const segments = String(text || '').split(/[;\n]/).map(s => s.trim()).filter(Boolean);
  if (!segments.length) return { ok: false, error: 'empty' };
  const hours = { weekly: {}, exceptions: {} };
  for (const seg of segments) {
    if (ALWAYS.has(seg.toLowerCase())) { hours.always = true; continue; }
    const m = /^(\S+)\s+(.+)$/.exec(seg);
    if (!m) return { ok: false, error: `can't read "${seg}"` };
    const r = ranges(m[2]);
    if (!r) return { ok: false, error: `can't read the times in "${seg}"` };
    if (validDate(m[1])) { hours.exceptions[m[1]] = r; continue; }
    const ds = days(m[1]);
    if (!ds) return { ok: false, error: `can't read the days in "${seg}"` };
    for (const d of ds) hours.weekly[d] = r;
  }
  if (hours.always) return { ok: true, hours: { always: true, exceptions: hours.exceptions } };
  if (!Object.keys(hours.weekly).length) return { ok: false, error: 'no weekly hours' };
  return { ok: true, hours };
}

const cap = (d) => d[0].toUpperCase() + d.slice(1);
const fmt = (r) => (r.length ? r.map(([a, b]) => `${a}-${b}`).join(', ') : 'closed');

export function formatHours(hours) {
  if (!hours) return '';
  const parts = [];
  if (hours.always) parts.push('24/7');
  else {
    let run = null;
    for (const d of DAYS) {
      const key = hours.weekly[d] ? fmt(hours.weekly[d]) : null;
      if (run && key === run.key && key !== null) { run.to = d; continue; }
      if (run?.key) parts.push(`${cap(run.from)}${run.to !== run.from ? `-${cap(run.to)}` : ''} ${run.key}`);
      run = { from: d, to: d, key };
    }
    if (run?.key) parts.push(`${cap(run.from)}${run.to !== run.from ? `-${cap(run.to)}` : ''} ${run.key}`);
  }
  for (const date of Object.keys(hours.exceptions || {}).sort()) parts.push(`${date} ${fmt(hours.exceptions[date])}`);
  return parts.join('; ');
}

const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** true / false in campus time; null when the hours aren't known. */
export function isOpenAt(hours, when, tz = CAMPUS_TZ) {
  if (!hours) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(when)).map(x => [x.type, x.value]));
  const today = `${p.year}-${p.month}-${p.day}`;
  const y = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) - 1)).toISOString().slice(0, 10);
  const idx = DAYS.indexOf(p.weekday.toLowerCase().slice(0, 3));
  const now = Number(p.hour) * 60 + Number(p.minute);
  const on = (date, d) => hours.exceptions?.[date] ?? (hours.always ? [['00:00', '24:00']] : hours.weekly?.[d] ?? []);

  for (const [a, b] of on(today, DAYS[idx])) {
    const o = minutes(a), c = minutes(b);
    if (o < c ? now >= o && now < c : now >= o) return true;
  }
  // Last night's range that runs past midnight (e.g. Sat 22:00-02:00, checked early Sunday).
  for (const [a, b] of on(y, DAYS[(idx + 6) % 7])) {
    const o = minutes(a), c = minutes(b);
    if (o > c && now < c) return true;
  }
  return false;
}

// A picked "YYYY-MM-DDTHH:MM" read as campus time, as epoch ms (null if unreadable). Exact except during the hour the
// clocks go back, where it picks one of the two.
export function campusTimeToUtc(local, tz = CAMPUS_TZ) {
  const guess = Date.parse(`${local}Z`);
  if (!Number.isFinite(guess)) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(guess)).map(x => [x.type, x.value]));
  const shown = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return guess - (shown - guess);
}
