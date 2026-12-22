import 'server-only';
import type { ArchiveDeadline } from './contracts';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.generated';
import { serviceRoleForAuditPreservation } from '@/utils/supabase/serviceRole';
import { ArchiveFailure, pageSchema, requireActive, requireCondition, type Source } from './contracts';

export function createArchiveSource(destination: string, client = serviceRoleForAuditPreservation(), deadline?: ArchiveDeadline): Source {
  return {
    async begin(positions, includeV1, signal) {
      signal = deadline?.(signal) ?? signal;
      const query = client.rpc('begin_audit_archive', { p_positions: positions, p_include_v1: includeV1 });
      const { data, error } = await (signal ? query.abortSignal(signal) : query);
      if (error || !data) throw new ArchiveFailure('unavailable');
      return data;
    },
    async page(run, cursor, signal) {
      signal = deadline?.(signal) ?? signal;
      const query = client.rpc('read_audit_archive', { p_run: run, p_cursor: cursor });
      const { data, error } = await (signal ? query.abortSignal(signal) : query);
      if (error || !data) throw new ArchiveFailure('unavailable');
      return pageSchema.parse(data);
    },
    async record(status, count) {
      const signal = deadline?.();
      const query = client.from('audit_events').insert({ action_type: 'audit.archive', resource_type: 'audit', outcome: 'success', details: { status, count } });
      const { error } = await (signal ? query.abortSignal(signal) : query);
      if (error) throw new ArchiveFailure('unavailable');
    },
    async cache(ordinal, digest, signal) {
      signal = deadline?.(signal) ?? signal;
      const query = client.rpc('cache_audit_archive', { p_destination: destination, p_ordinal: ordinal, p_digest: digest });
      const { error } = await (signal ? query.abortSignal(signal) : query);
      if (error) throw new ArchiveFailure('unavailable');
    },
  };
}

const stagingArchiveRpc = new Set([
  '/rest/v1/rpc/begin_audit_archive',
  '/rest/v1/rpc/read_audit_archive',
  '/rest/v1/rpc/cache_audit_archive',
]);

/** Server-only client fixed to one approved Staging origin and the archive RPCs.
 * Even accidental access through the SDK's other methods cannot send a request. */
export function createStagingArchiveSource(destination: string, origin: string, key: string, deadline: number, transport = fetch): Source {
  requireCondition(destination.startsWith('archive/staging/') && /^https:\/\/[a-z]{20}\.supabase\.co$/.test(origin) && key);
  const client = createClient<Database>(origin, key, {
    auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false },
    global: {
      fetch(input, init) {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        requireCondition(url.origin === origin && !url.username && !url.password && !url.search && !url.hash
          && stagingArchiveRpc.has(url.pathname) && init?.method === 'POST' && init.signal);
        requireActive(init.signal);
        if (!(Date.now() < deadline)) throw new ArchiveFailure('incomplete');
        return transport(url, { ...init, redirect:'error', cache:'no-store' });
      },
    },
  });
  return createArchiveSource(destination, client);
}
