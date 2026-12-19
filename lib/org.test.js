import { describe, it, expect, vi } from 'vitest';
import { resolveOperatorOrg, orgBlockMessage, logAudit } from './org.js';
import { supabase } from './supabase.js';

const rpcReturning = (result) => ({ rpc: vi.fn(() => Promise.resolve(result)) });

describe('B13 org resolution fails closed', () => {
  it('the shared client exposes rpc (org helpers were calling a method that did not exist)', () => {
    expect(typeof supabase.rpc).toBe('function');
  });
  it('resolves the operator org', async () => {
    expect(await resolveOperatorOrg(rpcReturning({ data: [7], error: null }))).toEqual({ status: 'ok', orgId: 7 });
  });
  it('treats a missing RPC as pre-cutover legacy mode', async () => {
    expect((await resolveOperatorOrg(rpcReturning({ data: null, error: { code: 'PGRST202' } }))).status).toBe('legacy');
  });
  it('blocks an operator with no org and any failed lookup after cutover', async () => {
    const none = await resolveOperatorOrg(rpcReturning({ data: [], error: null }));
    const failed = await resolveOperatorOrg(rpcReturning({ data: null, error: { code: '500' } }));
    const thrown = await resolveOperatorOrg({ rpc: () => Promise.reject(new Error('offline')) });
    for (const org of [none, failed, thrown]) expect(orgBlockMessage(org)).toBeTruthy();
    expect(orgBlockMessage({ status: 'ok', orgId: 1 })).toBeNull();
    expect(orgBlockMessage({ status: 'legacy' })).toBeNull();
  });
});

describe('logAudit', () => {
  it('reports whether the audit row was written', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = rpcReturning({ error: null });
    expect(await logAudit(db, 'catalog.machine.update', '1', { field: 'name' })).toEqual({ ok: true });
    expect(db.rpc).toHaveBeenCalledWith('log_audit', { p_action: 'catalog.machine.update', p_target: '1', p_metadata: { field: 'name' } });
    expect(await logAudit(rpcReturning({ error: { code: '42501' } }), 'x')).toEqual({ ok: false });
    quiet.mockRestore();
  });
});
