'use client';

import { useId, useState } from 'react';

import { AppButton } from '@/components/ui/AppButton';
import { AppDialog } from '@/components/ui/AppDialog';
import { AppTextField } from '@/components/ui/Fields';
import { Alert, FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, Stack, Typography } from '@/components/ui/mui';

import { CorrectionReadbackButton, type CorrectionAttemptLock, useCorrectionAttemptLock } from './CorrectionReadback';
import type { OwnCorrectionApplicationState, OwnCorrectionCommand, OwnCorrectionResult } from './correctionServer';

type Candidate = Readonly<{ key: string; proposedSeconds: number }>;
type Props = Readonly<{
  reviewKey: string;
  expectedRevision: string;
  workDate: string;
  candidates: readonly Candidate[];
  applicationState: OwnCorrectionApplicationState;
  submitRequestAction: (command: OwnCorrectionCommand) => Promise<OwnCorrectionResult>;
  routeReadback?: boolean;
}>;

const messages = {
  confirmed: 'この版の訂正を申請しました。承認はまだ行われていません。',
  changed: '確認中に候補が変わりました。画面を更新して最新の候補を確認してください。',
  unavailable: '申請できませんでした。画面を更新して現在の状態を確認してください。',
  unknown: '申請結果を確認できません。再送せず、最新の申請状況を確認してください。',
} as const;
type ResultStatus = keyof typeof messages;
const applicationLabels: Record<OwnCorrectionApplicationState, string> = {
  'not-submitted': '未申請',
  pending: '審査待ち',
  approved: '申請承認済み（勤怠の確定とは別）',
  returned: '差戻し済み',
};

function duration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds % 3600 / 60);
  const s = seconds % 60;
  return `${h}時間${m}分${s ? `${s}秒` : ''}`;
}

function OwnRequestBody({ reviewKey, expectedRevision, workDate, candidates, applicationState, submitRequestAction, routeReadback, attempt }: Props & {
  attempt: CorrectionAttemptLock;
}) {
  const [choice, setChoice] = useState(candidates.length === 1 ? candidates[0].key : '');
  const [reason, setReason] = useState('');
  const [confirm, showConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ResultStatus | null>(null);
  const title = useId();
  const candidateLabel = useId();
  const dialogTitle = useId();
  const candidate = candidates.find(item => item.key === choice);
  const normalized = reason.trim();
  const validReason = normalized.length > 0 && [...normalized].length <= 500 && new TextEncoder().encode(normalized).length <= 2_000;
  const ready = Boolean(applicationState !== 'pending' && candidate && validReason && !submitting && !attempt.attempted && result === null);

  async function submit() {
    if (!confirm || !candidate || !ready || !attempt.begin()) return;
    setSubmitting(true);
    showConfirm(false);
    try {
      const command = {
        reviewKey, expectedRevision, requestId: globalThis.crypto.randomUUID(), action: 'request-own-correction',
        candidateKey: candidate.key, reason: normalized,
      } as const;
      const response = await submitRequestAction(command);
      if (response?.status === 'confirmed') {
        setResult(response.reviewKey === reviewKey && response.expectedRevision === expectedRevision
          && response.requestId === command.requestId && response.action === command.action ? 'confirmed' : 'unknown');
      } else {
        setResult(response?.status === 'changed' || response?.status === 'unavailable' ? response.status : 'unknown');
      }
    } catch {
      setResult('unknown');
    } finally {
      // A fresh page, not another submission, is needed after any result.
      setSubmitting(false);
    }
  }

  return (
    <Stack component="section" aria-labelledby={title} spacing={2}>
      <Typography component="h2" variant="h6" id={title}>申請する訂正候補</Typography>
      <Typography>勤務日：<time dateTime={workDate}>{workDate}</time></Typography>
      <Typography>前回読込時の申請状況：{applicationLabels[applicationState]}</Typography>
      {applicationState === 'pending' ? (
        <Alert severity="info">審査が終わるまで、この案件の別の訂正候補は申請できません。</Alert>
      ) : candidates.length === 0 ? (
        <Alert severity="info">表示できる訂正候補がまだ準備されていません。ここからは申請できません。</Alert>
      ) : (
        <>
          <Typography variant="body2" color="text.secondary">ここで表示する時間は訂正候補です。承認済みの勤怠は変わりません。</Typography>
          {candidates.length === 1 ? <Typography>実働候補：{duration(candidates[0].proposedSeconds)}</Typography> : (
            <FormControl>
              <FormLabel id={candidateLabel}>実働候補を選択</FormLabel>
              <RadioGroup aria-labelledby={candidateLabel} value={choice} onChange={(_, value) => setChoice(value)}>
                {candidates.map((item, index) => (
                  <FormControlLabel key={item.key} value={item.key} control={<Radio disabled={submitting || attempt.attempted || result !== null} />}
                    label={`候補 ${index + 1}：${duration(item.proposedSeconds)}`} />
                ))}
              </RadioGroup>
            </FormControl>
          )}
          <AppTextField label="訂正理由" required multiline minRows={2} value={reason}
            slotProps={{ htmlInput: { maxLength: 500 } }} disabled={submitting || attempt.attempted || result !== null}
            onChange={event => setReason(event.target.value)} />
          <Stack direction="row">
            <AppButton disabled={!ready} onClick={() => showConfirm(true)}>申請を確認</AppButton>
          </Stack>
          {submitting && <Typography role="status">申請を送信しています。</Typography>}
          {result && <Alert severity={result === 'confirmed' ? 'success' : 'warning'}>{messages[result]}</Alert>}
        </>
      )}
      {routeReadback && attempt.attempted && !submitting && result === null && (
        <Typography role="status">この版は再送せず、最新の状態を読み直してください。</Typography>
      )}
      {routeReadback && (attempt.attempted || applicationState === 'pending') && !submitting && (
        <Stack direction="row"><CorrectionReadbackButton /></Stack>
      )}
      {confirm && ready && (
        <AppDialog open onClose={() => showConfirm(false)}
          title={<span id={dialogTitle}>この訂正を申請しますか？</span>} aria-labelledby={dialogTitle}
          actions={<>
            <AppButton variant="outlined" onClick={() => showConfirm(false)}>戻る</AppButton>
            <AppButton disabled={!ready} onClick={() => void submit()}>この版を申請</AppButton>
          </>}>
          <Typography>勤務日 {workDate} ／ 実働候補 {candidate ? duration(candidate.proposedSeconds) : '未確認'}</Typography>
          <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>申請理由：{normalized}</Typography>
        </AppDialog>
      )}
    </Stack>
  );
}

function OwnCorrectionRevision(props: Props) {
  const attempt = useCorrectionAttemptLock();
  const presentationKey = JSON.stringify([props.applicationState, props.candidates.map(candidate => [candidate.key, candidate.proposedSeconds])]);
  return <OwnRequestBody key={presentationKey} {...props} attempt={attempt} />;
}

export function OwnCorrectionRequestPanel(props: Props) {
  return <OwnCorrectionRevision key={JSON.stringify([props.reviewKey, props.expectedRevision])} {...props} />;
}
