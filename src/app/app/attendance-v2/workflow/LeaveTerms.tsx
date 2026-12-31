import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { asNullableRpcArg } from '@/types/json';
import { z } from 'zod';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '../admin/identity/additional/additionalIdentityWeb';

const unit = z.boolean().nullable();
const conditions = {
  fullDay: unit, halfDay: unit, hourly: unit, due: z.iso.date().nullable(),
};
const label = z.string().trim().min(1).max(48).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u);
const amount = z.int().nonnegative();
const terms = z.union([
  z.strictObject({
    ...conditions, status: z.literal('terms'), label: label.nullable(), expires: z.iso.date(), canName: z.boolean(),
  }),
  z.strictObject({
    ...conditions, label, remainingHalfDays: amount, requestedHalfDays: z.int().positive(),
    feasible: z.boolean(), expired: z.boolean(), requiredLeft: amount.nullable(), pastDue: unit,
    native: z.boolean(), scheduledSeconds: amount.max(86400), paidSeconds: amount.max(86400), workedSeconds: z.literal(0),
  }),
]);
const text = (allowed: boolean | null) => allowed === null ? '要確認' : allowed ? '対象' : '対象外';

async function access(ticket: string, expected?: string, name?: string) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const active = await readSelfAttendanceActiveWorkspace();
  if (!active || !z.uuid().safeParse(ticket).success) return null;
  const pin = pinWorkspace(active);
  if (expected !== undefined && pin !== expected) return null;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('attendance_v2_leave_terms', {
    p_org: active.organizationId, p_ticket: ticket, p_action: name ? 'name' : 'read', p_label: asNullableRpcArg<string>(name),
  });
  if (error) throw sanitizeDbError(error, 'attendance.leave.terms');
  const current = await readSelfAttendanceActiveWorkspace();
  return current && pinWorkspace(current) === pin && isAttendanceV2RuntimePermitted() ? { data, pin } : null;
}

export async function renderLeaveTerms(ticket: string, expected?: string) {
  const result = await access(ticket, expected).catch(() => null);
  const value = terms.safeParse(result?.data);
  if (!result || !value.success) return null;
  const { pin } = result;
  const row = value.data;
  async function create(form: FormData) {
    'use server';
    const created = await withSafeError('createCustomLeaveType', async () => {
      if (!isAttendanceV2RuntimePermitted()) return false;
      const name = label.safeParse(form.get('label'));
      if (!name.success || form.getAll('label').length !== 1) return false;
      const reply = await access(ticket, pin, name.data);
      return z.strictObject({ status: z.literal('created') }).safeParse(reply?.data).success;
    }).catch(() => false);
    if (!created) notFound();
    redirect('/app/attendance-v2/workflow/' + ticket);
  }
  return { canApprove: row.fullDay === true && row.label !== null, content: <Stack spacing={1}>
    <Typography variant="subtitle1" component="h3">{row.label ?? '独自休暇'}の適用条件</Typography>
    <Typography>全日 {text(row.fullDay)}　半日 {text(row.halfDay)}　時間単位 {text(row.hourly)}</Typography>
    {'status' in row ? <>
      <Typography>失効日 {row.expires}</Typography>
      {row.canName && <form action={create}><Stack spacing={1}>
        <AppTextField label="独自休暇の名称" name="label" required slotProps={{ htmlInput: { maxLength: 48 } }} />
        <AppButton type="submit">独自休暇を作成</AppButton>
      </Stack></form>}
      {row.label === null && !row.canName && <Alert severity="warning">休暇の種類が未確定です。担当者に確認してください。</Alert>}
      {!row.fullDay && <Alert severity="warning">全日取得の根拠がそろうまで承認できません。</Alert>}
    </> : <>
      {row.requiredLeft !== null && <Typography>期限 {row.due} までの必要取得残数 {row.requiredLeft / 2}日</Typography>}
      {row.pastDue && <Alert severity="warning">取得の確認期限を過ぎています。</Alert>}
      <Typography>{row.expired ? '失効済み' : '現在の残数 ' + row.remainingHalfDays / 2 + '日'}　取得案 {row.requestedHalfDays / 2}日
        （{row.feasible ? '残数内' : '要確認'}）</Typography>
      <Typography>{row.native ? '承認済み予定と給与契約を照合済み' : '予定・給与の比較用'}。実働への加算はありません。</Typography>
    </>}
  </Stack> };
}
