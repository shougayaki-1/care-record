'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { AppButton, AppDialog, AppTextField, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { useAttendanceMenu } from '@/features/attendance-v2/AttendanceMenuBoundary';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import {
  REVIEW_REASON_MAX_CODE_POINTS, reviewWorkedDuration, validManualReviewReason,
  type InitialReviewDisplay, type ReviewDecision, type ReviewOperation, type ReviewOutcome,
} from './reviewPresentation';
import { checkManualClockIntervals } from '../me/manual/manualIntervalInput';
import { dailyReviewHref } from './dailyReviewReturn';

const initialMessages: Record<InitialReviewDisplay['decisionState'], string> = {
  pending: '承認待ち', approved: '承認済み', remanded: '差し戻し',
};
const resultMessages: Record<ReviewOutcome, string> = {
  approved: 'この提出を承認しました。月締め・給与確定は別の手続きです。',
  remanded: 'この提出を差し戻しました。',
  changed: '提出または権限の状態が変わりました。再送せず、現在の状態を確認し、勤務日・勤務と休憩の区間・承認状態を照合してください。',
  held: '今は処理できません。再送せず、現在の状態を確認してください。',
  denied: 'この操作は利用できません。',
  unknown: '結果を確認できません。再送せず、現在の状態を確認してください。',
};

function SubmittedIntervals({ record }: Readonly<{ record: InitialReviewDisplay }>) {
  const checked = checkManualClockIntervals(record.workDate, record.intervals);
  const breaks = 'intervals' in checked ? checked.intervals.filter(row => row.kind === 'break') : null;
  const midnight = record.intervals.at(-1)?.until === '24:00:00';
  return <Stack spacing={1}>
    <Typography>提出された勤務時間：{reviewWorkedDuration(record.workedSeconds)}</Typography>
    {breaks && <Typography>{breaks.length
      ? '休憩区間の合計：' + reviewWorkedDuration(breaks.reduce((sum, row) => sum + (row.endSecond - row.startSecond), 0))
      : '休憩区間の申告はありません。休憩の有無は推測しません。'}</Typography>}
    <Box component="ol" aria-label="申告された勤務・休憩（日本時間）" sx={{ m: 0, pl: 3 }}>
      {record.intervals.map((row, index) => (
        <Typography key={`${row.from}-${index}`} component="li">
          {row.kind === 'work' ? '勤務' : '休憩'}：{row.from} ～ {row.until}
        </Typography>
      ))}
    </Box>
    {midnight && <Typography variant="body2" color="text.secondary">
      24:00:00 は翌日0時です。ここで確認するのは、この勤務日（日本時間）の区間だけです。
    </Typography>}
  </Stack>;
}

export function ManualInitialReviewView({ record, submit, revisionHref, readbackHref, backHref, backLabel }: Readonly<{
  record: InitialReviewDisplay; submit?: ReviewOperation; revisionHref?: string; readbackHref: string; backHref?: string; backLabel?: string;
}>) {
  const dialogId = useId();
  const attempt = useRef(false);
  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<'sending' | ReviewOutcome | null>(null);
  const resultAlert = useRef<HTMLDivElement>(null);
  useAttendanceMenu(result === null && reason !== '', result === 'sending');
  useEffect(() => {
    if (result && result !== 'sending') resultAlert.current?.focus();
  }, [result]);
  const trimmedReason = reason.trim();
  const validReason = validManualReviewReason(trimmedReason);

  function clearDialog() {
    setReason('');
    setDecision(null);
  }

  async function confirm() {
    if (!decision || !submit || attempt.current || record.decisionState !== 'pending' ||
      (decision === 'remand' && !validReason)) return;
    attempt.current = true;
    clearDialog();
    setResult('sending');
    try {
      const response = await submit(decision === 'approve' ? { action: 'approve' } : { action: 'remand', reason: trimmedReason });
      if (!Object.hasOwn(resultMessages, response)
        || (response === 'approved' && decision !== 'approve') || (response === 'remanded' && decision !== 'remand')) {
        setResult('unknown');
      } else {
        setResult(response);
      }
    } catch {
      setResult('unknown');
    }
  }

  return (
    <PageLayout>
      <PageBody maxWidth="sm">
        <PageHeader title="本人提出の確認" />
        <Stack spacing={2}>
          {result ? (
            result === 'sending' ? <Typography role="status">確認中です。</Typography> : (
              <>
                <Alert ref={resultAlert} tabIndex={-1} severity={result === 'approved' || result === 'remanded' ? 'success' : 'warning'}
                  role={result === 'approved' || result === 'remanded' ? 'status' : 'alert'}>{resultMessages[result]}</Alert>
                <Box><AppButton href={readbackHref} variant="outlined">現在の状態を確認</AppButton></Box>
              </>
            )
          ) : (
            <>
              <SectionCard>
                <Stack spacing={1.5}>
                  <Typography component="h2" variant="h6" sx={{ overflowWrap: 'anywhere' }}>{record.workerLabel}</Typography>
                  <Typography>勤務日（日本時間）：<time dateTime={record.workDate}>{record.workDate}</time></Typography>
                  <Typography role="status">{initialMessages[record.decisionState]}</Typography>
                  <SubmittedIntervals record={record} />
                  <Typography color="text.secondary" variant="body2">この画面は1日の提出を扱います。月締め・給与は別の手続きです。</Typography>
                </Stack>
              </SectionCard>
              {submit && record.decisionState === 'pending' && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <AppButton onClick={() => setDecision('approve')}>この勤務を承認</AppButton>
                  <AppButton variant="outlined" onClick={() => setDecision('remand')}>差し戻す</AppButton>
                </Stack>
              )}
            </>
          )}
          <Box><AppButton href={backHref ?? dailyReviewHref(record.workDate)}
            variant="text">{backLabel ?? (backHref ? '担当案件一覧へ戻る' : '対象日の審査一覧へ')}</AppButton></Box>
        </Stack>
        {decision && (
          <AppDialog open onClose={clearDialog} aria-labelledby={dialogId}
            title={<span id={dialogId}>{decision === 'approve' ? 'この勤務を承認しますか？' : 'この提出を差し戻しますか？'}</span>}
            actions={<>
              <AppButton variant="outlined" onClick={clearDialog}>確認に戻る</AppButton>
              <AppButton disabled={decision === 'remand' && !validReason} onClick={() => void confirm()}>
                {decision === 'approve' ? '承認を確定' : '差し戻しを確定'}
              </AppButton>
            </>}>
            <Stack spacing={2}>
              <Typography sx={{ overflowWrap: 'anywhere' }}>{record.workerLabel}：<time dateTime={record.workDate}>{record.workDate}</time></Typography>
              <SubmittedIntervals record={record} />
              {decision === 'approve'
                ? <Typography>勤務・休憩の区間を確認した上で、この1日の提出を承認します。</Typography>
                : <AppTextField label="差し戻し理由" value={reason} onChange={event => setReason(event.target.value)} required
                  error={trimmedReason.length > 0 && !validReason}
                  helperText={`本人に表示されます。第三者の個人情報を書かないでください（${Array.from(trimmedReason).length}/${REVIEW_REASON_MAX_CODE_POINTS}文字）。`}
                  slotProps={{ htmlInput: { maxLength: 1_500 } }} />}
            </Stack>
          </AppDialog>
        )}
      {revisionHref && <Box sx={{ mt: 2 }}><AppButton href={revisionHref}>提出後の訂正を確認</AppButton></Box>}
      </PageBody>
    </PageLayout>
  );
}
