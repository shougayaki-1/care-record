import { randomUUID } from 'node:crypto';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { AppButton, AppTextField, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { pinWorkspace } from '../../admin/identity/additional/additionalIdentityWeb';
import { phases } from '../../workflow/access';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';
import { leaveView, readAmount } from './contract';
import { LeaveRequestForm } from './LeaveRequestForm';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;
const path = '/app/attendance-v2/me/leave';

async function current() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w) return null;
  const context = await readAttendanceV2SelfContext({ organizationId: w.organizationId, projection: 'current' });
  if (context.status !== 'available-context' || context.mode !== 'formal' || context.actorId !== w.actorId) return null;
  return {
    pin: [pinWorkspace(w), context.modeVersion, context.grantVersion].join('/'),
    args: { p_org: w.organizationId, p_mode: context.modeVersion, p_grant: context.grantVersion },
  };
}

export default async function Page({ searchParams }: { searchParams: Promise<{ day?: string; retry?: string }> }) {
  const { day: query, retry } = await searchParams;
  const parsed = z.iso.date().safeParse(query ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date()));
  const ctx = await current();
  if (!ctx || !parsed.success) notFound();
  const day = parsed.data;
  const pin = ctx.pin;
  const client = await createSessionClient();
  const { data, error } = await client.rpc('attendance_v2_own_leave', { ...ctx.args, p_day: day });
  const view = leaveView.safeParse(data);
  if (error || !view.success || (await current())?.pin !== pin) notFound();
  const { choices, history } = view.data;
  const request = randomUUID();
  async function submit(form: FormData) {
    'use server';
    const result = await withSafeError('requestOwnLeave', async () => {
      const active = await current();
      if (!active || active.pin !== pin) return null;
      const selected = z.string().regex(/^(0|[1-9]\d?)$/u).safeParse(form.get('choice'));
      if (!selected.success || form.getAll('choice').length !== 1) return null;
      const choice = choices[Number(selected.data)];
      const amount = choice && readAmount(form, choice);
      if (!amount) return null;
      const db = await createSessionClient();
      const reply = await db.rpc('attendance_v2_own_leave', {
        ...active.args, p_day: day, p_lot: choice.id, p_request: request, ...amount,
      });
      if (reply.error) throw sanitizeDbError(reply.error, 'attendance.leave.submit');
      const ticket = z.strictObject({ ticket: z.uuid() }).safeParse(reply.data);
      return ticket.success && (await current())?.pin === pin ? ticket.data.ticket : null;
    }).catch(() => null);
    redirect(result ? '/app/attendance-v2/workflow/' + result : path + '?day=' + day + '&retry=1');
  }
  return <PageLayout><PageBody maxWidth="sm">
    <PageHeader title="休暇の申請・残数" description="承認された休暇は、今後の予定分も残数から差し引いています。" />
    <Stack spacing={2}>
      <Stack component="form" method="get" action={path} direction="row" spacing={1}>
        <AppTextField type="date" label="休暇日" name="day" defaultValue={day} key={day}
          required slotProps={{ inputLabel: { shrink: true } }} />
        <AppButton type="submit" variant="outlined">日付を変更</AppButton>
      </Stack>
      {retry === '1' && <Alert severity="warning">申請結果を確認できません。申請状況と、勤務予定・休日暦、残数、担当者の設定をご確認ください。</Alert>}
      {history.map(item => <AppButton key={item.ticket} variant="outlined" href={'/app/attendance-v2/workflow/' + item.ticket}>
        {day} の申請　{phases[item.phase]}
      </AppButton>)}
      <SectionCard>
        {choices.length ? <LeaveRequestForm key={request} submit={submit}
          choices={choices.map(({ id, ...choice }) => { void id; return choice; })}
          active={history.some(item => item.phase === 'submit' || item.phase === 'approve')} />
          : <Typography>この日の休暇規程・付与残数を確認できません。勤怠担当者にご確認ください。</Typography>}
      </SectionCard>
      <AppButton variant="text" href="/app/attendance-v2/me">マイ勤怠に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
