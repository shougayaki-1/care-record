import { isAttendanceV2CorrectionPermitted } from '@/features/attendance-v2/correction-review/correctionServer';
import { ClockCorrectionPanel } from './ClockCorrectionPanel';
import { readClockCorrection } from './clockCorrection';
import { randomUUID } from 'node:crypto';
import { confirmTerminal, terminalRoute } from './terminal';
import { TerminalPanel } from './TerminalPanel';
import { notFound, redirect } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { withSafeError } from '@/utils/errors';
import { Stack, Typography } from '@/components/ui/mui';
import { PunchSyncReadback } from '@/features/attendance-v2/punch-sync/PunchSyncReadback';
import { punchRecovery, ownPunchDay, punchAdmission, submitPunch } from './punchWeb';
import { visitDutyReader } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import { VISIT_DUTY_OWN_PATH } from '@/features/attendance-v2/visit-duty/visitDutyWeb';
import { PunchPanel } from './PunchPanel';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function OwnPunch({ searchParams }: Readonly<{
  searchParams: Promise<{ correction?: string | string[] }>;
}>) {
  const admission = await punchAdmission().catch(() => null);
  if (!admission) notFound();
  const route = await terminalRoute(admission).catch(() => null);
  if (!route) notFound();
  const event = randomUUID();
  const day = await ownPunchDay(admission).catch(() => null);
  if (!day) notFound();
  const { scope } = admission;
  const requests = await punchRecovery(scope).catch(() => null);
  const correctionDate = (await searchParams).correction;
  const correction = requests && correctionDate
    ? await readClockCorrection(scope, correctionDate).catch(() => null) : null;
  const visitDate = (await visitDutyReader.readNavigation())?.ownDate;
  if ((await punchAdmission().catch(() => null))?.scope !== scope) notFound();
  const labels = { clock_in: '出勤', clock_out: '退勤', break_start: '休憩開始', break_end: '休憩終了' };
  const reasons = { missed: '打刻忘れ', duplicate: '二重打刻', wrong_time: '時刻誤り' };
  async function recover(form: FormData) {
    'use server';
    const saved = await withSafeError('requestPunchRecovery', () => punchRecovery(scope, form));
    if (!saved) notFound();
    redirect('/app/attendance-v2/me/punch');
  }
  async function shared(_state: 'idle' | 'held', form: FormData): Promise<'idle' | 'held'> {
    'use server';
    const accepted = await withSafeError('confirmTerminalPunch', () => confirmTerminal(scope, event, form))
      .catch(() => false);
    if (!accepted) return 'held';
    redirect('/app/attendance-v2/me/punch');
  }
  async function sync(input: unknown) {
    'use server';
    return withSafeError('submitOwnPunch', () => submitPunch(scope, input));
  }
  const local = process.env.APP_ENV === 'test' && process.env.E2E_TEST_ENV === 'true'
    && process.env.E2E_PUNCH_JOURNAL === 'true' && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.E2E_SUPABASE_TARGET_URL ?? '');
  return <PageLayout>
    <InnerPageHeader title="自分の打刻" titleComponent="h1" />
    <PageBody maxWidth="sm"><SectionCard>
      {route === 'shared' ? <TerminalPanel key={event} submit={shared} />
        : <PunchPanel key={scope} journal={local ? scope : undefined} sync={sync} />}
    </SectionCard>
      {day.message && <Typography>{day.message}</Typography>}
      <PunchSyncReadback view={day.view} />
      {visitDate && <SectionCard><Stack spacing={1}>
        <Typography component="h2" variant="h6">訪問前後の勤務</Typography>
        <Typography>申告対象日の準備・業務移動・記録作成は勤務申告に区間を追加できます。打刻の時刻は変更されません。</Typography>
        <AppButton href={VISIT_DUTY_OWN_PATH + '?date=' + visitDate}>{visitDate} の勤務申告を開く</AppButton>
      </Stack></SectionCard>}
      {requests && isAttendanceV2CorrectionPermitted() &&
        <ClockCorrectionPanel scope={scope} view={correction} requested={!!correctionDate}
          recoveryRow={day.view.state === 'snapshot' ? day.view.rows.findIndex((row, i) =>
            row.kind === 'clock_out' && day.times[i] === correction?.originalUntil) : -1} />}
      {requests && <SectionCard><Stack spacing={2}>
        <Typography component="h2" variant="h6">打刻の確認申請</Typography>
        <Typography>担当者の確認待ちとして保存します。打刻原本と実働の集計は変わりません。</Typography>
        <details><summary>打刻を忘れたとき</summary>
          <form action={recover}><Stack spacing={1}>
            <input type="hidden" name="reason" value="missed" />
            <AppTextField type="datetime-local" label="実際の日時（日本時間）" name="local" required
              slotProps={{ inputLabel: { shrink: true } }} />
            {Object.entries(labels).map(([kind, text]) =>
              <AppButton key={kind} type="submit" name="kind" value={kind}>{text}の打刻忘れを申請</AppButton>)}
          </Stack></form>
        </details>
        {day.view.state === 'snapshot' && day.view.rows.map((row, index) =>
          <details key={index} id={'punch-recovery-' + index}><summary>{row.occurredAt} {labels[row.kind]}を確認</summary>
            <form action={recover}><Stack spacing={1}>
              <input type="hidden" name="kind" value={row.kind} />
              <input type="hidden" name="time" value={day.times[index]} />
              <AppButton type="submit" name="reason" value="duplicate">二重打刻を申請</AppButton>
              <AppButton type="submit" name="reason" value="wrong_time">時刻の誤りを申請</AppButton>
            </Stack></form>
          </details>)}
        {requests.map((r, index) => <Typography key={index}>
          {new Date(r.time).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}　{labels[r.kind]}　{reasons[r.reason]}（確認待ち）
        </Typography>)}
      </Stack></SectionCard>}
    </PageBody>
  </PageLayout>;
}
