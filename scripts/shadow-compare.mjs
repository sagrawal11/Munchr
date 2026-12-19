// Shadow-compare (Q02, docs/rollout.md): what the reports and the public labels show under the legacy and current
// readers, side by side, from the same database. Read-only.
//
//   NEXT_PUBLIC_SUPABASE_URL=… NEXT_PUBLIC_SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… \
//     node scripts/shadow-compare.mjs [--days 30]
//
// The service role reads events (they're private); set MUNCHR_ORG_ID after the tenant cutover. Refuses anything but
// a local database unless --remote is passed, which needs the owner's go-ahead.
import { createClient } from '@supabase/supabase-js';
import { fetchMachinesFromDb } from '../lib/catalog.js';
import { fetchReportEvents, formatRate } from '../lib/demandReport.js';
import { compareReports, compareLabels } from '../lib/shadow.js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url) && !process.argv.includes('--remote')) {
  console.error(`Refusing ${url || '(no NEXT_PUBLIC_SUPABASE_URL)'}: not a local database. Pass --remote only with the owner's go-ahead.`);
  process.exit(1);
}
const at = process.argv.indexOf('--days');
const days = at > 0 ? Number(process.argv[at + 1]) || 30 : 30;
const since = new Date(Date.now() - days * 864e5).toISOString();

const supabase = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data, error } = await fetchReportEvents(supabase, { since });
if (error) throw new Error(`events: ${error.message}`);
const org = process.env.MUNCHR_ORG_ID;
const events = org ? data.filter(e => String(e.org_id) === org) : data; // the service role sees every org

const on = await fetchMachinesFromDb();
process.env.MUNCHR_EVIDENCE_LABELS = '0';
const off = await fetchMachinesFromDb();
if (on.status !== 'ok' || off.status !== 'ok') throw new Error(`catalog: ${on.status} / ${off.status}`);

const show = (metric, v) => (metric.endsWith('rate') ? formatRate(v) : v);
console.log(`Reports over ${events.length} events since ${since.slice(0, 10)}. Legacy = what NEXT_PUBLIC_ANALYTICS_V2=0 sends.`);
console.table(compareReports(events, on.machines).map(r => ({ metric: r.metric, current: show(r.metric, r.current), legacy: show(r.metric, r.legacy) })));
console.log(`Public labels for ${on.machines.length} machines, MUNCHR_EVIDENCE_LABELS off → on:`);
console.table(Object.entries(compareLabels(off.machines, on.machines, Date.now()))
  .sort((a, b) => b[1] - a[1]).map(([change, items]) => ({ change, items })));
