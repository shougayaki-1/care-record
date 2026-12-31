import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { statementDetail } from '@/features/attendance-v2/ordinary-payroll-candidate/statement';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';

export function selfStatementEnabled() {
  return isAttendanceV2RuntimePermitted()
    && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_CANDIDATE_ENABLED === 'true'
    && process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_SOURCE_VERIFICATION_ENABLED === 'true'
    && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED === 'true'
    && process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_VALUE_EVIDENCE_ENABLED === 'true';
}

type Request = { p_org: string; p_mode: number; p_grant: number; p_month?: string };
async function read(request: Request) {
  if (!selfStatementEnabled()) return null;
  const db = await createSessionClient();
  if (!selfStatementEnabled()) return null;
  const result = await db.rpc('read_attendance_v2_own_statement', request);
  if (result.error || !selfStatementEnabled()) return null;
  return result.data;
}

function enabled(calculation: 'ordinary' | 'multirate') {
  return calculation === 'ordinary' || process.env.CARE_RECORD_ATTENDANCE_V2_MULTIRATE_CANDIDATE_ENABLED === 'true';
}

export async function statementMonth(request: Omit<Request, 'p_month'>) {
  const result = z.strictObject({ start: z.iso.date(), calculation: z.enum(['ordinary', 'multirate']) })
    .safeParse(await read(request));
  return result.success && enabled(result.data.calculation) ? result.data.start : null;
}

async function releasedStatement(request: Required<Request>) {
  const parsed = statementDetail.safeParse(await read(request));
  if (!parsed.success || (request.p_month.endsWith('-01')
    ? parsed.data.start.slice(0, 7) !== request.p_month.slice(0, 7)
    : parsed.data.start !== request.p_month) || !enabled(parsed.data.calculation)) return null;
  return parsed.data;
}

export async function ownStatement(month?: string) {
  try {
    if (!selfStatementEnabled() || (month && !z.iso.date().safeParse(month + '-01').success)) return null;
    const actor = await readSelfAttendanceActiveWorkspace();
    if (!actor) return null;
    const scope = { organizationId: actor.organizationId, projection: 'current' } as const;
    const own = await readAttendanceV2SelfContext(scope);
    if (own.status !== 'available-context' || own.mode !== 'formal' || own.actorId !== actor.actorId
      || own.organizationId !== actor.organizationId) return null;
    const viewer = { p_org: actor.organizationId, p_mode: own.modeVersion, p_grant: own.grantVersion };
    const start = month ? month + '-01' : await statementMonth(viewer);
    if (!start) return null;
    const request = { ...viewer, p_month: start };
    const first = await releasedStatement(request);
    if (!first || !isDeepStrictEqual(actor, await readSelfAttendanceActiveWorkspace())) return null;
    const last = await releasedStatement(request);
    const final = await readAttendanceV2SelfContext(scope);
    return last && isDeepStrictEqual(first, last) && final.status === 'available-context' && final.mode === 'formal'
      && final.actorId === own.actorId && final.organizationId === own.organizationId && final.staffId === own.staffId
      && final.modeVersion === own.modeVersion && final.grantVersion === own.grantVersion
      && isDeepStrictEqual(actor, await readSelfAttendanceActiveWorkspace()) && selfStatementEnabled() && enabled(last.calculation) ? last : null;
  } catch { return null; }
}
