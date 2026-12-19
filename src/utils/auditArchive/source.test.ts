import { describe, expect, it, vi } from 'vitest';
import { createStagingArchiveSource } from './source';

vi.mock('@/utils/supabase/serviceRole', () => ({
  serviceRoleForAuditPreservation() { throw new Error('shared client must not be used by Staging'); },
}));

const origin = 'https://abcdefghijklmnopqrst.supabase.co';
const run = '15000000-0000-4000-8000-000000000011';

describe('fixed Staging archive REST source', () => {
  it('uses the existing Supabase SDK over an exact-origin RPC-only abortable transport', async () => {
    const signal = new AbortController().signal;
    const paths: string[] = [];
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      expect(url.origin).toBe(origin);
      expect(init).toMatchObject({ method:'POST', redirect:'error', cache:'no-store', signal });
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic-only');
      if (url.pathname.endsWith('/begin_audit_archive')) {
        expect(JSON.parse(String(init?.body))).toEqual({ p_positions:{}, p_include_v1:true });
        return Response.json(run);
      }
      if (url.pathname.endsWith('/read_audit_archive')) return Response.json({ items:[],cursor:null,more:false });
      expect(JSON.parse(String(init?.body))).toMatchObject({p_destination:'archive/staging/pre-cutover/',p_ordinal:'1'});
      return new Response(null,{status:204});
    };
    const source = createStagingArchiveSource('archive/staging/pre-cutover/',origin,'synthetic-only',Date.now()+1_000,transport);
    await expect(source.begin({},true,signal)).resolves.toBe(run);
    await expect(source.page(run,null,signal)).resolves.toEqual({items:[],cursor:null,more:false});
    await expect(source.cache('1','a'.repeat(64),signal)).resolves.toBeUndefined();
    await expect(source.record('inventory','0')).rejects.toMatchObject({category:'unavailable'});
    expect(paths).toEqual(['/rest/v1/rpc/begin_audit_archive','/rest/v1/rpc/read_audit_archive','/rest/v1/rpc/cache_audit_archive']);
  });

  it('keeps credentials inside the pinned origin and expiry and never retries an ambiguous cache response', async () => {
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error('synthetic transport failure'));
    const controller = new AbortController();
    expect(() => createStagingArchiveSource('archive/production/pre-cutover/',origin,'synthetic-only',Date.now()+500,transport)).toThrow();
    expect(() => createStagingArchiveSource('archive/staging/pre-cutover/',origin+'/rest','synthetic-only',Date.now()+500,transport)).toThrow();
    const expiry = createStagingArchiveSource('archive/staging/pre-cutover/',origin,'synthetic-only',Date.now()-1,transport);
    await expect(expiry.cache('1','a'.repeat(64),controller.signal)).rejects.toThrow();

    const active = createStagingArchiveSource('archive/staging/pre-cutover/',origin,'synthetic-only',Date.now()+1_000,transport);
    const stopped = AbortSignal.abort();
    await expect(active.begin({},true,stopped)).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
    await expect(active.cache('1','a'.repeat(64),controller.signal)).rejects.toMatchObject({category:'unavailable'});
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
