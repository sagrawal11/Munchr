import { fetchMachinesFromDb } from '../../../lib/catalog';

// Public catalog read for the student app. `source` tells the client what it got:
//   live         → the database answered (an empty list is a real, empty catalog)
//   unconfigured → this deployment has no database; the client may use its dated fallback
//   error        → the read failed (503); the client may use its dated fallback
export const dynamic = 'force-dynamic';

export async function GET() {
  const result = await fetchMachinesFromDb();
  if (result.status === 'ok') {
    // The catalog changes rarely; cache at the edge so a flood hits the CDN, not Supabase
    // (amplification/cost mitigation). Inventory edits become visible within ~60s.
    return Response.json(
      { source: 'live', machines: result.machines, popular: result.popular || [] },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=60' } }
    );
  }
  if (result.status === 'unconfigured') return Response.json({ source: 'unconfigured', machines: null });
  return Response.json({ source: 'error', machines: null }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}
