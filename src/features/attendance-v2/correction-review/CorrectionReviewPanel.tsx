'use client';

import { useId, useState } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { AppDialog } from '@/components/ui/AppDialog';
import { AppTextField } from '@/components/ui/Fields';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';

import { CorrectionReadbackButton, type CorrectionAttemptLock, useCorrectionAttemptLock } from './CorrectionReadback';

type Decision = 'approve' | 'remand';

type CorrectionReviewRecord = Readonly<{
  reviewKey: string;
  expectedRevision: string;
  state: 'pending' | 'approved' | 'returned';
  evidence: 'complete' | 'incomplete' | 'source-changed';
  subjectLabel: string;
  workDate: string;
  previousApprovedSeconds: number | null;
  proposedSeconds: number | null;
  reason: string;
  // Only a current server decision may supply operation-specific grants.
  reviewOperations?: Readonly<{
    approve: boolean;
    remand: boolean;
  }>;
}>;

export type CorrectionReviewCommand = Readonly<{
  reviewKey: string;
  expectedRevision: string;
  requestId: string;
}> & (
  | Readonly<{ action: 'approve' }>
  | Readonly<{ action: 'remand'; reason: string }>
);

export type CorrectionReviewResult =
  | Readonly<{ status: 'confirmed'; action: Decision; reviewKey: string; expectedRevision: string; requestId: string }>
  | Readonly<{ status: 'changed' | 'unavailable' | 'unknown' }>;

type ReviewProps = Readonly<{
  record: CorrectionReviewRecord;
  // Optional only while the authority/atomic writer is not wired. The UI must
  // never stand in for authorization, idempotency, or an audit receipt.
  submitDecisionAction?: (command: CorrectionReviewCommand) => Promise<CorrectionReviewResult>;
  routeReadback?: boolean;
}>;

type ReviewState =
  | Readonly<{ state: 'ready' }>
  | Readonly<{ state: 'submitting' }>
  | Readonly<{ state: 'settled'; status: 'approved' | 'returned' | 'changed' | 'unavailable' | 'unknown' }>;

const resultMessages = {
  approved: 'この版の承認を確認しました。現在の勤怠への反映は、画面を更新して確認してください。',
  returned: 'この版の差戻しを確認しました。対象の状態は、画面を更新して確認してください。',
  changed: '確認中に候補が更新されました。最新の版を読み直してください。',
  unavailable: 'この操作は実行できませんでした。最新の状態と権限を確認してください。',
  unknown: '処理の結果を確認できません。再送せず、最新の状態を確認してください。',
} as const;

function validSeconds(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

function duration(value: number | null): string {
  if (!validSeconds(value)) return '未確認';
  const h = Math.floor(value / 3600);
  const m = Math.floor(value % 3600 / 60);
  const s = value % 60;
  return `${h}時間${m}分${s ? `${s}秒` : ''}`;
}

function keyIsPresent(value: string): boolean {
  return value.length > 0 && value === value.trim();
}

function knownWorkDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === value;
}

function statusAfterSubmit(result: CorrectionReviewResult, command: CorrectionReviewCommand): Extract<ReviewState, { state: 'settled' }>['status'] {
  if (result?.status === 'confirmed') {
    if (result.action !== command.action || result.reviewKey !== command.reviewKey ||
      result.expectedRevision !== command.expectedRevision || result.requestId !== command.requestId) {
      return 'unknown';
    }
    return result.action === 'approve' ? 'approved' : 'returned';
  }
  if (result?.status === 'changed' || result?.status === 'unavailable') return result.status;
  return 'unknown';
}

function CorrectionReviewBody({ record, submitDecisionAction, routeReadback, attempt }: ReviewProps & {
  attempt: CorrectionAttemptLock;
}) {
  const heading = useId();
  const dialogTitle = useId();
  const [dialog, setDialog] = useState<Decision | null>(null);
  const [remandReason, setRemandReason] = useState('');
  const [review, setReview] = useState<ReviewState>({ state: 'ready' });
  const previous = record.previousApprovedSeconds;
  const proposed = record.proposedSeconds;
  const delta = validSeconds(previous) && validSeconds(proposed) ? proposed - previous : null;
  const mayReview = Boolean(submitDecisionAction && record.state === 'pending' && keyIsPresent(record.reviewKey)
    && keyIsPresent(record.expectedRevision) && keyIsPresent(record.subjectLabel) && knownWorkDate(record.workDate));
  const mayApprove = mayReview && record.reviewOperations?.approve === true && record.evidence === 'complete' && validSeconds(proposed);
  const mayRemand = mayReview && record.reviewOperations?.remand === true && record.evidence !== 'source-changed';
  const active = review.state === 'ready' && !attempt.attempted;
  const busy = review.state === 'submitting';

  function open(action: Decision) {
    if (!active || (action === 'approve' ? !mayApprove : !mayRemand)) return;
    setRemandReason('');
    setDialog(action);
  }

  async function submit() {
    if (!dialog || !submitDecisionAction || !active ||
      (dialog === 'approve' ? !mayApprove : !mayRemand || !remandReason.trim()) || !attempt.begin()) return;
    setReview({ state: 'submitting' });
    try {
      const base = {
        reviewKey: record.reviewKey,
        expectedRevision: record.expectedRevision,
        requestId: globalThis.crypto.randomUUID(),
      };
      const command: CorrectionReviewCommand = dialog === 'approve' ? { ...base, action: 'approve' }
        : { ...base, action: 'remand', reason: remandReason.trim() };
      setReview({ state: 'settled', status: statusAfterSubmit(await submitDecisionAction(command), command) });
    } catch {
      setReview({ state: 'settled', status: 'unknown' });
    } finally {
      setDialog(null);
      setRemandReason('');
    }
  }

  return (
    <Stack component="section" aria-labelledby={heading} spacing={2}>
      <Typography component="h2" variant="h6" id={heading}>勤怠の訂正案を確認</Typography>
      <Typography>
        {record.state === 'pending' ? '審査待ち。以前の承認済み実績は更新されていません。'
          : record.state === 'approved' ? 'この案は承認済みです。' : 'この案は差戻し済みです。'}
      </Typography>
      <Box component="dl" sx={{ m: 0, '& dd': { ml: 0, mb: 1, overflowWrap: 'anywhere' } }}>
        <Typography component="dt" fontWeight="bold">確認する職員・勤務日</Typography>
        <Typography component="dd">{record.subjectLabel.trim() || '職員名未確認'} ／ {knownWorkDate(record.workDate)
          ? <time dateTime={record.workDate}>{record.workDate}</time> : '勤務日未確認'}</Typography>
        <Typography component="dt" fontWeight="bold">以前の承認済み実働</Typography>
        <Typography component="dd">{duration(previous)}</Typography>
        <Typography component="dt" fontWeight="bold">今回の訂正候補</Typography>
        <Typography component="dd">{duration(proposed)}</Typography>
        <Typography component="dt" fontWeight="bold">差分（候補と以前の承認版）</Typography>
        <Typography component="dd">{delta === null ? '未確認' : delta === 0 ? '増減なし' : `${delta < 0 ? '減少' : '増加'} ${duration(Math.abs(delta))}`}</Typography>
        <Typography component="dt" fontWeight="bold">申請理由</Typography>
        <Typography component="dd" sx={{ whiteSpace: 'pre-wrap' }}>{record.reason.trim() || '表示できる理由がありません。'}</Typography>
      </Box>
      {record.state === 'pending' && record.evidence === 'source-changed' && (
        <Alert severity="warning">申請の根拠となる版が変わったため、この画面では承認も差戻しもできません。解消手順を確認してください。</Alert>
      )}
      {record.state === 'pending' && record.evidence === 'incomplete' &&
        <Alert severity="warning">根拠がそろっていないため、この版を承認できません。</Alert>}
      {review.state === 'settled' && (
        <Alert severity={review.status === 'approved' || review.status === 'returned' ? 'success' : 'warning'}>
          {resultMessages[review.status]}
        </Alert>
      )}
      {routeReadback && attempt.attempted && review.state === 'ready' && record.state === 'pending' && (
        <Typography role="status">この版は再送せず、最新の状態を読み直してください。</Typography>
      )}
      {routeReadback && attempt.attempted && !busy && (
        <Box><CorrectionReadbackButton /></Box>
      )}
      {(mayApprove || mayRemand) && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {mayApprove && <AppButton disabled={!active} onClick={() => open('approve')}>承認を確認</AppButton>}
          {mayRemand && <AppButton disabled={!active} variant="outlined" onClick={() => open('remand')}>差戻しを確認</AppButton>}
        </Stack>
      )}
      {dialog && (
        <AppDialog
          open aria-labelledby={dialogTitle}
          title={<span id={dialogTitle}>{dialog === 'approve' ? 'この訂正案を承認しますか？' : 'この訂正案を差し戻しますか？'}</span>}
          loading={busy}
          onClose={() => { if (!busy) setDialog(null); }}
          actions={<>
            <AppButton variant="text" disabled={busy} onClick={() => setDialog(null)}>戻る</AppButton>
            <AppButton loading={busy} disabled={dialog === 'remand' && !remandReason.trim()} onClick={() => void submit()}>
              {dialog === 'approve' ? 'この版を承認' : '理由を添えて差し戻す'}
            </AppButton>
          </>}
        >
          <Stack spacing={2}>
            <Typography>対象：{record.subjectLabel} ／ <time dateTime={record.workDate}>{record.workDate}</time></Typography>
            <Typography>訂正候補の実働：{duration(proposed)}</Typography>
            {dialog === 'remand' && (
              <AppTextField label="差戻し理由" required multiline minRows={3} disabled={busy}
                value={remandReason} onChange={event => setRemandReason(event.target.value)} />
            )}
          </Stack>
        </AppDialog>
      )}
    </Stack>
  );
}

function CorrectionReviewRevision(props: ReviewProps) {
  const attempt = useCorrectionAttemptLock();
  const { record, submitDecisionAction } = props;
  // Candidate/state changes or operation revocation unmount the old control;
  // a late completion then cannot surface a success in the replacement view.
  const presentationKey = JSON.stringify([
    record.reviewKey, record.expectedRevision, record.state, record.evidence,
    record.subjectLabel, record.workDate, record.proposedSeconds,
    record.reviewOperations?.approve === true, record.reviewOperations?.remand === true,
    Boolean(submitDecisionAction),
  ]);
  return <CorrectionReviewBody key={presentationKey} {...props} attempt={attempt} />;
}

export function CorrectionReviewPanel(props: ReviewProps) {
  return <CorrectionReviewRevision key={JSON.stringify([props.record.reviewKey, props.record.expectedRevision])} {...props} />;
}
