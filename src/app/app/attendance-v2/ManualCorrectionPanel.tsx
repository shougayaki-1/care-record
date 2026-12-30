'use client';

import { useManualExitWarning } from './useManualExitWarning';
import { useEffect, useId, useRef, useState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { useAttendanceMenu } from '@/features/attendance-v2/AttendanceMenuBoundary';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { ManualWorkIntervalForm, type ManualOwnEntryCommand } from './me/manual/ManualOwnEntryPanel';
import { SubmittedIntervals } from './initial-reviews/SubmittedIntervals';
import { ManualCorrectionTotals } from './ManualCorrectionTotals';
import { manualReviewReasonField } from './initial-reviews/reviewPresentation';
import type { CorrectionAction, CorrectionOutcome, ManualCorrectionView } from './manualRevisionContract';

type Status = CorrectionOutcome | 'sending';
type ReviewAction = 'approve' | 'remand' | 'withdraw';
const copy: Record<CorrectionOutcome, string> = {
  submitted: '訂正を未承認で提出しました。元の承認版は変わりません。',
  withdrawn: '訂正申請を取り下げました。以前の承認は変更していません。',
  approved: '新しい勤務版を承認しました。締め済みの場合は別途、締め直しが必要です。',
  remanded: '訂正を差し戻しました。本人は内容を見直して再提出できます。',
  held: 'この操作は現在利用できません。最新の状態を確認してください。',
  changed: '対象または権限が変わりました。再送せず「現在の訂正状況を確認」を開いてください。勤務日と承認状態を確認し、勤務・休憩の区間が表示された場合は内容を見直してください。',
  unknown: '結果を確認できません。この操作を再送せず、現在の状態を読み直してください。',
};
const decisions = { pending: '訂正の承認待ち', approved: '承認済み', remanded: '差し戻し', withdrawn: '訂正取下げ済み' } as const;
const actionLabel = { approve: 'この訂正版を承認', remand: 'この訂正版を差し戻す', withdraw: 'この訂正申請を取り下げる' } as const;

export function ManualCorrectionPanel({ view, action, href, back, returnHref, actualsHref, initialReviewHref, backLabel = '元の勤務へ戻る' }: Readonly<{
  view: ManualCorrectionView; action: CorrectionAction; href: string; back: string; backLabel?: string; returnHref?: string;
  actualsHref?: string;
  initialReviewHref?: string;
}>) {
  const [selected, setSelected] = useState<ReviewAction | null>(null);
  const [reason, setReason] = useState('');
  const controls = useId();
  const restore = useRef<ReviewAction | null>(null);
  const reasonLabel = selected === 'remand' ? '差し戻し理由' : '取下げ理由';
  const { trimmedReason, validReason, reasonError, helperText } = manualReviewReasonField(reason, reasonLabel);
  useEffect(() => {
    if (selected) {
      document.getElementById(controls + (selected === 'approve' ? '-notice' : '-reason'))?.focus();
    } else if (restore.current) {
      document.getElementById(controls + '-' + restore.current)?.focus();
      restore.current = null;
    }
  }, [controls, selected]);
  const [outcome, setOutcome] = useState<Status | null>(null);
  useManualExitWarning(outcome === 'sending' || (outcome === null && reason !== ''));
  // The amendment form owns its result and focus. Its source snapshot is stale once dispatched.
  const [amendmentStarted, setAmendmentStarted] = useState(false);
  const attempted = useRef(false);
  useAttendanceMenu(outcome === null && reason !== '', outcome === 'sending');
  const resultAlert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (outcome && outcome !== 'sending') resultAlert.current?.focus();
  }, [outcome]);
  async function review(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || attempted.current || (selected !== 'approve' && !validReason)) return;
    attempted.current = true;
    setOutcome('sending');
    try {
      const requestId = crypto.randomUUID();
      setOutcome(await action(selected === 'approve' ? { action: selected, requestId } : { action: selected, requestId, reason: trimmedReason }));
    } catch { setOutcome('unknown'); }
  }
  async function send(command: ManualOwnEntryCommand, reason: string) {
    if (attempted.current) return 'unknown' as const;
    attempted.current = true;
    setAmendmentStarted(true);
    try {
      const result = await action({ ...command, rows: command.rows.map(row => ({ ...row })), action: 'submit', reason });
      return result === 'submitted' || result === 'changed' || result === 'held' || result === 'unknown' ? result : 'unknown';
    } catch { return 'unknown' as const; }
  }
  const warning = outcome === 'unknown' || outcome === 'changed' || outcome === 'held';
  const hideSnapshot = amendmentStarted || warning || outcome === 'sending';
  // The dedicated reviewer read returns the latest approved intervals after approval,
  // and the submitted intervals after remand. A withdrawal can instead return the original day.
  const reviewed = view.workerLabel !== null && !view.heldForReseal && (
    (view.state === 'approved' && view.previousApprovedSeconds !== null) ||
    (view.state === 'remanded' && view.proposedSeconds !== null)
  );
  return <PageLayout><InnerPageHeader title={view.workerLabel ? '勤務の訂正を審査' : '自分の勤務を訂正'} titleComponent="h1" />
    <PageBody maxWidth="sm"><Stack spacing={2}>
      {!hideSnapshot && <>
        <Typography>勤務日（日本時間）：<time dateTime={view.workDate}>{view.workDate}</time></Typography>
        {view.workerLabel && <Typography>職員：{view.workerLabel}</Typography>}
        <SectionCard><Stack spacing={1}>
          {outcome && <Typography color="text.secondary" variant="body2">操作前の表示です。現在の承認状態は再読して確認してください。</Typography>}
          <Typography component="h2" variant="subtitle1">{decisions[view.state]}</Typography>
          <ManualCorrectionTotals previous={view.previousApprovedSeconds} stage={view.state}
            proposed={view.proposedSeconds} />
          {view.reason !== null && <Typography sx={{ overflowWrap: 'anywhere' }}>{view.state === 'remanded' ? '差し戻し理由' : '理由'}：{view.reason}</Typography>}
          <Typography variant="body2">承認・締め・給与確定は別です。以前の承認・締めの記録は削除しません。</Typography>
        </Stack></SectionCard>
        {view.heldForReseal && <Alert severity="info" role="status">この月は先に提出した訂正の確認か再締めが必要です。差し戻された日があれば、その日の内容を確認してください。</Alert>}
      </>}
      {outcome ? <Alert ref={resultAlert} tabIndex={-1} severity={warning ? 'warning' : 'info'}
        role={warning ? 'alert' : 'status'}>{outcome === 'sending' ? '確認結果を記録中です。' : copy[outcome]}</Alert> : <>
        {view.canSubmit && (
          <ManualWorkIntervalForm workDate={view.workDate} readbackHref={href}
            submitAction={async () => 'held'} amendment={{
              initialRows: view.rows, previousApprovedSeconds: view.previousApprovedSeconds, submit: send,
            }} />
        )}
        {(view.canReview || view.canWithdraw || reviewed) && <SectionCard><Stack spacing={1}>
          <Typography component="h2" variant="subtitle1">
            {view.state === 'approved' ? '承認済みの勤務・休憩（日本時間）'
              : view.state === 'remanded' ? '差し戻した勤務・休憩（日本時間）' : '提出された勤務・休憩（日本時間）'}
          </Typography>
          <SubmittedIntervals record={{ workDate: view.workDate, intervals: view.rows }} />
          {view.canReview && !selected && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <AppButton type="button" id={controls + '-approve'} onClick={() => setSelected('approve')}>承認を確認</AppButton>
            <AppButton type="button" id={controls + '-remand'} onClick={() => setSelected('remand')} variant="outlined">差し戻しを確認</AppButton>
          </Stack>}
        </Stack></SectionCard>}
        {view.canWithdraw && !selected && <Box><AppButton type="button" variant="outlined" id={controls + '-withdraw'} onClick={() => setSelected('withdraw')}>取下げを確認</AppButton></Box>}
        {selected && <Box component="form" onSubmit={review}><Stack spacing={1.5}>
          {selected !== 'approve' && <AppTextField id={controls + '-reason'} label={reasonLabel} multiline minRows={2} required
            value={reason} onChange={event => setReason(event.target.value)} error={!!reasonError}
            helperText={helperText} />}
          <Typography id={controls + '-notice'} tabIndex={-1} variant="body2">いま表示している版だけが対象です。給与や請求の状態は変更しません。</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <AppButton type="submit" disabled={selected !== 'approve' && !validReason}>{actionLabel[selected]}</AppButton>
            <AppButton type="button" variant="outlined" onClick={() => { restore.current = selected; setSelected(null); setReason(''); }}>戻る</AppButton>
          </Stack>
        </Stack></Box>}
      </>}
      {initialReviewHref && initialReviewHref !== back && view.workerLabel && !view.heldForReseal && !warning && outcome !== 'sending' &&
        (outcome === 'approved' || outcome === 'remanded' || (!outcome && (view.state === 'approved' || view.state === 'remanded'))) && (
        <SectionCard component="section" aria-label="元の本人提出と訂正の確認">
          <Stack spacing={1}>
            <Typography component="h2" variant="subtitle1">元の本人提出と訂正</Typography>
            <Typography variant="body2">
              {outcome === 'approved' || outcome === 'remanded'
                ? '操作の受付結果を表示しています。最新の訂正状態は下の再確認から読み直してください。'
                : view.state === 'approved'
                  ? 'この訂正版の承認済み状態です。元の提出は別の画面で確認できます。'
                  : 'この訂正版を差し戻した状態です。本人からの新たな訂正があれば、最新状態の再確認で確認します。'}
            </Typography>
            <AppButton href={initialReviewHref} variant="outlined" sx={{ minHeight: 44, alignSelf: { xs: 'stretch', sm: 'flex-start' } }}>
              元の本人提出の確認へ戻る
            </AppButton>
          </Stack>
        </SectionCard>
      )}
      {initialReviewHref && initialReviewHref !== back && view.workerLabel && !outcome && view.state === 'pending' && !view.heldForReseal && (
        <AppButton href={initialReviewHref} variant="text" intent="secondary"
          sx={{ minHeight: 44, alignSelf: { xs: 'stretch', sm: 'flex-start' } }}>元の本人提出の確認へ戻る</AppButton>
      )}
      {outcome !== 'sending' && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton href={href} variant="outlined">現在の訂正状況を確認</AppButton>
        {actualsHref && <AppButton href={actualsHref} variant="outlined">この日の実働と日超過を確認</AppButton>}
        {returnHref && <AppButton href={returnHref} variant="text">同じ日のマイ勤怠へ戻る</AppButton>}
        <AppButton href={back} variant="text">{backLabel}</AppButton>
      </Stack>}
    </Stack></PageBody>
  </PageLayout>;
}
