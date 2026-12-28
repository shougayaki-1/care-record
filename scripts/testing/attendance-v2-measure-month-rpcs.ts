/**
 * Isolated synthetic QA only. Invoke from a test request with genuine
 * Supabase SSR cookies. This module has no route, authentication bypass,
 * service client, database writer, fixture loader or result storage.
 */
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';

const reads = {
  time: 'read_attendance_v2_ordinary_calculation_case',
  pay: 'read_attendance_v2_ordinary_payroll_candidate_case',
} as const;

type Sample = Readonly<
  | { status: 'ready'; ms: number; sha256: string }
  | { status: 'timeout' | 'unavailable'; ms: number }
>;

export async function measureMonthRpc(
  kind: keyof typeof reads,
  organizationId: string,
  caseId: string,
): Promise<Sample> {
  if (process.env.NODE_ENV !== 'test' || process.env.APP_ENV !== 'local'
      || process.env.EXTERNAL_INTEGRATIONS_ENABLED !== 'false'
      || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{3,4}$/u.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '')
      || !Object.hasOwn(reads, kind)
      || !z.uuid().safeParse(organizationId).success || !z.uuid().safeParse(caseId).success) {
    throw new Error('Isolated local QA request required');
  }

  const { createSessionClient, getAuthedUser } = await import('../../src/utils/supabase/auth');
  const actor = await getAuthedUser();
  const db = await createSessionClient();
  const start = performance.now();
  const { data, error } = await db.rpc(reads[kind], {
    p_organization_id: organizationId,
    p_case_id: caseId,
  });
  const ms = Math.round(performance.now() - start);
  const current = await getAuthedUser();
  if (current.id !== actor.id || current.sessionId !== actor.sessionId) {
    return { ms, status: 'unavailable' };
  }
  if (error || !data || typeof data !== 'object' || Array.isArray(data) || data.status !== 'ready') {
    return { ms, status: error?.code === '57014' ? 'timeout' : 'unavailable' };
  }

  const frame = data.frame;
  if (!frame || typeof frame !== 'object' || Array.isArray(frame) || frame.caseId !== caseId) {
    return { ms, status: 'unavailable' };
  }
  // Hash the entire decoded response, including versions, expiry and pins.
  const sha256 = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  return { ms, status: 'ready', sha256 };
}
