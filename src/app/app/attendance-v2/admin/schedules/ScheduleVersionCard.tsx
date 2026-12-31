'use client';

import { useActionState, useState } from 'react';
import { AppButton, AppTextField, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import type { ScheduleCardView, ScheduleOutcome } from './scheduleWorkbench';
import { SchedulePlanSummary } from '@/features/attendance-v2/schedule/SchedulePlanSummary';

type Action = (prior: ScheduleOutcome, form: FormData) => Promise<ScheduleOutcome>;
const formatDate = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });
const outcomeCopy: Readonly<Record<Exclude<ScheduleOutcome, 'idle'>, string>> = {
  proposed: '勤務予定の提案を記録しました。別の担当者が独立確定するまで、確定版にはなりません。',
  confirmed: 'この勤務予定を確定しました。実働・勤怠承認・給与は変更していません。',
  unavailable: 'この操作は保留です。最新の予定と担当範囲、協定上限を超える見込みがないかを確認してください。',
  unknown: '結果を確認できません。再送せず、同じ勤務日の予定と確定版を読み直してください。',
};

export function ScheduleVersionCard({ view, action, day, readback }: Readonly<{
  view: ScheduleCardView; action?: Action; day: string; readback: string;
}>) {
  const [open, setOpen] = useState(false);
  const review = view.action === 'confirm';
  const [outcome, execute, pending] = useActionState<ScheduleOutcome, FormData>(async (prior, form) => {
    if (prior !== 'idle') return prior;
    if (!action) return 'unavailable';
    try {
      const result = await action(prior, form);
      if (result === 'unavailable') return result;
      if (view.action === 'propose' && result === 'proposed') return result;
      if (review && result === 'confirmed') return result;
      return 'unknown';
    } catch {
      // A lost response cannot tell us whether the pinned operation committed.
      return 'unknown';
    }
  }, 'idle');

  if (outcome !== 'idle') return <SectionCard>
    <Stack spacing={1.5}>
      <Typography component="h2" variant="subtitle1">
        <time dateTime={day}>{day}</time>　{review ? '勤務予定の独立確定' : '勤務予定の提案'}
      </Typography>
      <Alert severity={outcome === 'unknown' ? 'warning' : outcome === 'unavailable' ? 'info' : 'success'} role="status">
        {outcomeCopy[outcome]}
      </Alert>
      <Typography variant="body2">一覧を開いたら、対象の職員・事業所と予定の版を照合してください。</Typography>
      <AppButton href={readback} variant="outlined" sx={{ alignSelf: 'flex-start' }}>同じ勤務日の予定・確定版を確認</AppButton>
    </Stack>
  </SectionCard>;

  const actionLabel = review ? 'この版を独立確定' : 'この予定を提案';
  return <SectionCard>
    <Stack spacing={1.5}>
      <Typography component="h2" variant="subtitle1">{view.workerLabel} / {view.officeLabel}</Typography>
      <SchedulePlanSummary title={review ? '提案された予定（日本時間）' : '現在のシフト（日本時間）'} plan={view.current} />
      {view.previous && <>
        <SchedulePlanSummary title={`現在の独立確定版（版 ${view.previous.version}）`} plan={view.previous.plan} />
        <Typography variant="body2" color="text.secondary">
          確定日 <time dateTime={view.previous.confirmedAt}>{formatDate.format(new Date(view.previous.confirmedAt))}</time>
        </Typography>
      </>}
      {view.proposedAt && view.expiresAt && <Typography variant="body2" color="text.secondary">
        登録 <time dateTime={view.proposedAt}>{formatDate.format(new Date(view.proposedAt))}</time> /
        確認期限 <time dateTime={view.expiresAt}>{formatDate.format(new Date(view.expiresAt))}</time>
      </Typography>}
      {!action && view.action === 'none' && <Typography color="text.secondary" variant="body2">
        この画面から実行できる提案・確認はありません。
      </Typography>}
      {review && !view.canReauthenticateWithPassword && <Alert severity="info">独立確定にはパスワードによる本人確認が必要です。</Alert>}
      {action && !open && <AppButton onClick={() => setOpen(true)} sx={{ alignSelf: 'flex-start' }}>
        {review ? '確定前の確認を開く' : '提案前の確認を開く'}
      </AppButton>}
      {action && open && <Stack component="form" action={execute} spacing={1.5} aria-label={actionLabel}>
        <input type="hidden" name="intent" value={review ? 'confirm' : 'propose'} />
        <Typography variant="body2">{review
          ? '表示された勤務予定を、他の担当者の提案と照合して確定します。'
          : '現在のシフトを別の担当者に提案します。この操作だけでは確定しません。'}</Typography>
        {review && <AppTextField name="password" label="現在のパスワード" type="password" autoComplete="current-password"
          inputProps={{ maxLength: 1024 }} required disabled={pending} />}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <AppButton type="submit" disabled={pending}>{pending ? '確認中' : actionLabel}</AppButton>
          <AppButton type="button" variant="outlined" onClick={() => setOpen(false)} disabled={pending}>やめる</AppButton>
        </Stack>
      </Stack>}
    </Stack>
  </SectionCard>;
}
