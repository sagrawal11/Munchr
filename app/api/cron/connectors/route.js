// D05: runs every verified connector that is due. The host's scheduler calls this with
// "Authorization: Bearer $CRON_SECRET" (no schedule is configured until a connector is verified; see
// docs/rollout.md). Each connector's org comes from the server's config, never from the request.
import { timingSafeEqual } from 'node:crypto';
import { createServerClient } from '../../../../lib/supabase';
import { parseConnectors, isDue, pullFeed, runConnector } from '../../../../lib/integrations/schedule';

export const dynamic = 'force-dynamic';

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get('authorization') || '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error) => { throw Object.assign(new Error(error.message), { transient: !error.code }); };

export async function GET(req) {
  if (!authorized(req)) return reply({ error: 'unauthorized' }, 401);
  if (process.env.NEXT_PUBLIC_IMPORTS === '0') return reply({ paused: true });
  const { connectors, problems } = parseConnectors(process.env.MUNCHR_CONNECTORS);
  for (const p of problems) console.error('connector config:', p);
  const verified = connectors.filter(c => c.verified);
  if (!verified.length) return reply({ ran: [], problems: problems.length });
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return reply({ error: 'unconfigured' }, 503);

  const db = createServerClient();
  const ran = [];
  for (const c of verified) {
    try {
      const last = await db.from('connector_runs').select('started_at')
        .eq('org_id', c.orgId).eq('connector', c.id).order('started_at', { ascending: false }).limit(1);
      if (last.error) fail(last.error);
      if (!isDue(c, last.data[0]?.started_at)) continue;
      const out = await runConnector(c, {
        start: async () => {
          const { data, error } = await db.rpc('start_connector_run', { p_org: c.orgId, p_connector: c.id });
          if (error) fail(error);
          return data;
        },
        finish: async (id, o) => {
          const { error } = await db.rpc('finish_connector_run', { p_run: id, p_status: o.status, p_attempts: o.attempts,
            p_import: o.importId, p_newest: o.newestAt, p_alerts: o.alerts, p_error: o.error });
          if (error) fail(error);
        },
        pull: (conn) => pullFeed(conn),
        loadMachines: async () => {
          const { data, error } = await db.from('machines')
            .select('id,name,building,org_id,external_id,source_provider, machine_inventory(slot,status,products(name))')
            .eq('org_id', c.orgId);
          if (error) fail(error);
          return data;
        },
        importBatch: (batch) => db.rpc('import_batch_for', { p_org: c.orgId, p_actor: `connector:${c.id}`, p_batch: batch, p_commit: true }),
      });
      for (const a of out.alerts || []) console.warn('connector alert:', c.id, a.kind, a.detail);
      ran.push({ id: c.id, status: out.status, alerts: (out.alerts || []).map(a => a.kind) });
    } catch (e) {
      console.error('connector run failed:', c.id, e.message);
      ran.push({ id: c.id, status: 'failed' });
    }
  }
  return reply({ ran, problems: problems.length });
}
