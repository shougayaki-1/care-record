import 'server-only';
import { randomUUID } from 'node:crypto';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '../admin/identity/additional/additionalIdentityWeb';

const event = z.enum(['contact', 'follow-up', 'reviewed']);
const count = z.int().min(0).max(2678400);
const flag = z.boolean().nullable();
const schema = z.strictObject({
  version: z.int().positive().nullable(), canEdit: z.boolean(),
  seconds: count.min(1), threshold: z.int().min(1).max(100), over: z.boolean(), warn: z.boolean(),
  worked: count, remaining: count, shortGap: flag, longRun: flag, shortRest: flag,
  annualExceeded: flag, specialExceeded: flag, next: event.nullable(),
  history: z.strictObject({ operation: event, at: z.iso.datetime({ offset: true }) }).array().max(3).nullable(),
});
const steps = { contact: '面談の案内', 'follow-up': '勤務の見直し', reviewed: '対応完了' };
const state = (v: boolean | null) => v === null ? '資料不足' : v ? '要対応' : '基準内';
const numeric = z.string().regex(/^[0-9]{1,3}$/).transform(Number);
const target = z.strictObject({
  hours: numeric.pipe(z.int().min(0).max(744)), minutes: numeric.pipe(z.int().min(0).max(59)),
  seconds: numeric.pipe(z.int().min(0).max(59)), threshold: numeric.pipe(z.int().min(1).max(100)),
});
export async function renderLimitFollowup(ticket: string, expected?: string) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const active = await readSelfAttendanceActiveWorkspace();
  if (!active || !z.uuid().safeParse(ticket).success) return null;
  const pin = pinWorkspace(active);
  if (expected && expected !== pin) return null;
  const db = await createSessionClient();
  const args = { p_org: active.organizationId, p_ticket: ticket };
  const { data, error } = await db.rpc('manage_attendance_v2_work_limit', { ...args, p_action: 'read', p_input: {} });
  const row = schema.safeParse(data);
  const current = await readSelfAttendanceActiveWorkspace();
  if (error || !row.success || !current || pinWorkspace(current) !== pin || !isAttendanceV2RuntimePermitted()) return null;
  const { canEdit, next, seconds, threshold, history, version } = row.data;
  const request = randomUUID();
  const path = expected ? '/app/attendance-v2/workflow/' + ticket : '/app/attendance-v2/me/work-limit/' + ticket;
  async function save(form: FormData) {
    'use server';
    const saved = await withSafeError('saveAttendanceLimit', async () => {
      if (!isAttendanceV2RuntimePermitted()) return false;
      const actor = await readSelfAttendanceActiveWorkspace();
      if (!actor || pinWorkspace(actor) !== pin || (!canEdit && !next)) return false;
      let preferences = {};
      if (canEdit) {
        const fields = ['hours', 'minutes', 'seconds', 'threshold'];
        if (fields.some(x => form.getAll(x).length !== 1)) return false;
        const choice = target.safeParse(Object.fromEntries(fields.map(x => [x, form.get(x)])));
        if (!choice.success) return false;
        const v = choice.data;
        const total = v.hours * 3600 + v.minutes * 60 + v.seconds;
        if (total < 1 || total > 2678400 || (total === seconds && v.threshold === threshold)) return false;
        preferences = { seconds: total, threshold: v.threshold };
      }
      const client = await createSessionClient();
      const reply = await client.rpc('manage_attendance_v2_work_limit', {
        ...args, p_action: next ?? 'target', p_input: { version, request, ...preferences },
      });
      if (reply.error) throw sanitizeDbError(reply.error, 'attendance.limit');
      return z.strictObject({ status: z.literal('saved') }).safeParse(reply.data).success;
    }).catch(() => false);
    if (!saved) notFound();
    redirect(path);
  }
  return <Stack spacing={1.5}>
    <Typography variant="h6" component="h2">勤務の確認と対応</Typography>
    <Typography>勤務間隔 {state(row.data.shortGap)}　連勤 {state(row.data.longRun)}　休日 {state(row.data.shortRest)}</Typography>
    <Typography>年間の時間外 {state(row.data.annualExceeded)}　特別条項の回数 {state(row.data.specialExceeded)}</Typography>
    <Typography>現在の目標 {Math.floor(seconds / 3600)}時間{Math.floor(seconds / 60) % 60}分{seconds % 60}秒　通知 {threshold}%</Typography>
    {row.data.warn && <Alert severity="warning">{row.data.over ? '目標を超える見込みです。' : '通知基準に達しました。'}実績は引き続き記録できます。</Alert>}
    {history?.map(h => <Typography key={h.operation}>{steps[h.operation]}　{new Date(h.at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}</Typography>)}
    {(canEdit || next) && <form action={save}><Stack spacing={2}>
      {canEdit && <>
        <Typography>この月の自主目標を変更します。承認時点の記録は保持されます。</Typography>
        <Stack direction="row" spacing={1}>
          <AppTextField label="目標の時間" required name="hours" defaultValue={Math.floor(seconds / 3600)} />
          <AppTextField label="分" required name="minutes" defaultValue={Math.floor(seconds / 60) % 60} />
          <AppTextField label="秒" required name="seconds" defaultValue={seconds % 60} />
        </Stack>
        <AppTextField label="自主通知の割合（%）" required name="threshold" defaultValue={threshold} helperText="1〜100の整数で指定します。" />
      </>}
      <AppButton type="submit">{next ? steps[next] + 'を記録' : '自主目標を変更'}</AppButton>
    </Stack></form>}
  </Stack>;
}
