'use server';

import { z } from 'zod';
import { ExpectedActionError, sanitizeDbError, withActionResult } from '@/utils/errors';
import { assertOrgRole, createSessionClient } from '@/utils/supabase/auth';

const effect = z.enum(['time', 'payroll']);
const selection = z.object({
  day: z.iso.date().refine(day => day >= '1001-01-01' && day <= '9998-12-31'),
  staff: z.uuid().nullable(),
  effect,
}).strict();
const request = selection.extend({ staff: z.uuid(), requestId: z.uuid() });
const view = z.object({
  enabled: z.boolean(),
  people: z.array(z.object({
    id: z.uuid(), name: z.string(), archived: z.boolean(), time: z.boolean(), payroll: z.boolean(),
  })),
  periods: z.array(z.object({
    start: z.iso.date(), end: z.iso.date(),
    state: z.enum(['unrequested', 'queued', 'retry', 'failed', 'current', 'held', 'excluded']),
    checkedAt: z.iso.datetime({ offset: true }).nullable(),
    reason: z.string().nullable(),
    workedSeconds: z.number().int().min(0).max(86_400).nullable(),
  })),
  failures: z.array(z.object({ staff: z.uuid(), effect, day: z.iso.date() })),
});

export type RecalculationSelection = z.infer<typeof selection>;
export type RecalculationView = z.infer<typeof view>;

function checkedResult(result: { data: unknown; error: { code: string } | null }) {
  const code = result.error?.code;
  if (code === '42501') throw new ExpectedActionError('FORBIDDEN', 'この職員の再計算を行う権限がありません。');
  if (code === '55000') throw new ExpectedActionError('NOT_CONFIGURED', '勤怠・給与の利用を停止しています。');
  if (code === '40001') throw new ExpectedActionError('VERSION_CONFLICT', '元の記録が更新されました。最新の状態を確認してください。');
  if (result.error) throw sanitizeDbError({ code }, 'attendance.recalculation');
  const parsed = view.safeParse(result.data);
  if (!parsed.success) throw sanitizeDbError({ code: 'invalid_recalc_result' }, 'attendance.recalculation');
  return parsed.data;
}

export async function readRecalculation(organizationId: string, input: RecalculationSelection) {
  return withActionResult('readRecalculation', async () => {
    await assertOrgRole(organizationId);
    const parsed = selection.safeParse(input);
    if (!parsed.success) throw new ExpectedActionError('VALIDATION_ERROR', '職員と対象日を確認してください。');
    const { staff, day, effect } = parsed.data;
    const db = await createSessionClient();
    return checkedResult(await db.rpc('read_attendance_recalculation', {
      p_org: organizationId, p_day: day, p_effect: effect, ...(staff && { p_staff: staff }),
    }));
  });
}

export async function rerunRecalculation(organizationId: string, input: z.infer<typeof request>) {
  return withActionResult('rerunRecalculation', async () => {
    await assertOrgRole(organizationId);
    const parsed = request.safeParse(input);
    if (!parsed.success) throw new ExpectedActionError('VALIDATION_ERROR', '職員と対象日を確認してください。');
    const { staff, day, effect, requestId } = parsed.data;
    const db = await createSessionClient();
    // Exact staff authorization, the request key and the append-only
    // attendance.recalculation.requested event are one transaction.
    return checkedResult(await db.rpc('rerun_attendance_calculation', {
      p_org: organizationId, p_staff: staff, p_day: day, p_effect: effect, p_request: requestId,
    }));
  });
}
