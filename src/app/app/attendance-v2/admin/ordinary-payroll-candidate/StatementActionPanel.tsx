'use client';

import { useActionState, useEffect, useRef } from 'react';
import type { ActionResult } from '@/types/actionResult';
import { readActionResult } from '@/utils/actionResult';
import { AppButton, AppTextField, PageSection } from '@/components/ui';
import { workDuration } from '@/features/attendance-v2/payroll-trial/payrollPresentation';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { StatementAction, StatementResult } from '@/features/attendance-v2/ordinary-payroll-candidate/statement';

const steps = {
  prepare: '明細を作成', review: '算定根拠を確認', finalize: '総支給額を確定',
  release: 'CSV発行を承認', issue: 'CSVを発行', retrieve: '発行済みCSVを取得',
};
const recorded = {
  prepare: '明細を作成しました。内容を読み直して算定根拠を確認してください。',
  review: '算定根拠を確認しました。確定担当者が引き継ぎます。',
  finalize: '総支給額を確定しました。発行承認の担当者が引き継ぎます。',
  release: 'CSV発行を承認しました。', issue: 'CSVを発行しました。取得担当者がダウンロードできます。',
  retrieve: '取得を記録しました。',
};
const problems = {
  held: '保留しました。最新の勤務と給与設定、担当権限を確認してください。',
  unknown: '受付結果を確認できません。再送せず、状況を読み直してください。',
};
type Outcome = { success: boolean; message: string };

const correctionSteps = {
  prepare: '訂正明細を作成', review: '訂正内容と差額を確認', finalize: '旧確定版を解除して再確定',
  release: '訂正版の発行を承認', issue: '訂正版のCSVを発行', retrieve: '訂正後のCSVを取得',
};
function durationDifference(value: number) {
  return (value > 0 ? '+' : value < 0 ? '−' : '') + workDuration(Math.abs(value));
}
const money = new Intl.NumberFormat('ja-JP');
const difference = new Intl.NumberFormat('ja-JP', { signDisplay: 'exceptZero' });

export function StatementActionPanel({ action, submitAction, worked, gross }: {
  action: StatementAction; worked: number; gross: number;
  submitAction(form: FormData): Promise<ActionResult<StatementResult>>;
}) {
  const { stage, progress, publish, correction } = action;
  const review = correction?.review;
  const step = correction ? correctionSteps[stage] : steps[stage];
  const [result, submit, pending] = useActionState<Outcome | null, FormData>(async (prior, form) => {
    if (prior) return prior;
    try {
      const res = await readActionResult(submitAction(form));
      if (res.status === 'held' || res.status === 'unknown') return { success: false, message: problems[res.status] };
      if (res.status === 'recorded' && res.stage === stage && res.published === publish)
        return { success: true, message: recorded[stage] + (publish ? '本人にこの明細を公開しました。' : '') };
      if (res.status === 'download' && stage === 'retrieve') {
        const url = URL.createObjectURL(new Blob([res.csv], { type: 'text/csv;charset=utf-8' }));
        try {
          const link = document.createElement('a');
          link.href = url;
          link.download = correction?.kind === 'adjustment' ? 'care-record-adjustment.csv' : 'care-record-statement.csv';
          link.click();
        } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
        return { success: true, message: 'CSVを取得しました。確定明細ID ' + res.recordId };
      }
    } catch { /* An unknown response must not trigger another dispatch. */ }
    return { success: false, message: problems.unknown };
  }, null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => { if (result) feedback.current?.focus(); }, [result]);
  const password = ['review', 'finalize', 'release'].includes(stage);
  return <PageSection component="section"><Stack spacing={1.5}>
    <Typography component="h2" variant="h6">{step}</Typography>
    {correction && <Alert severity="warning">
      {correction.kind === 'adjustment'
        ? '発行済みです。出力は直近の発行版との差額のみです。支給や自動相殺は行いません。'
        : '旧確定版は未発行です。再確定後に新しい総額を出力します。'}
    </Alert>}
    {review && <>
      <Typography>旧確定額 {money.format(review.previousGross)}円　実働 {workDuration(review.previousSeconds)}</Typography>
      <Typography>旧確定版との差 {difference.format(gross - review.previousGross)}円　実働 {durationDifference(worked - review.previousSeconds)}</Typography>
      {correction?.kind === 'adjustment' && <Typography>
        発行版との差額 {difference.format(gross - review.baselineGross)}円　実働 {durationDifference(worked - review.baselineSeconds)}
      </Typography>}
      <Typography variant="body2">{review.days.length ? '再締め・計算対象の変更日 ' + review.days.join('、') : '給与の算定根拠が再承認されました。'}</Typography>
      <Typography variant="body2">再確定には独立した承認が必要です。旧確定額と発行履歴は残ります。</Typography>
    </>}
    {result ? <Alert ref={feedback} tabIndex={-1} severity={result.success ? 'success' : 'warning'}
      role={result.success ? 'status' : 'alert'} sx={{ overflowWrap: 'anywhere' }}>{result.message}</Alert>
      : progress !== 'pending' ? <Typography role="status">{progress === 'waiting' ? '前の手続きの完了を待っています。' : '担当の手続きは完了しました。'}</Typography>
      : password && !action.canReauthenticateWithPassword ? <Alert severity="warning">パスワードでの本人確認が必要です。</Alert>
      : <Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
        {stage === 'release' && <Alert severity="info">{publish ? '発行承認と同時に、この確定版を職員本人へ公開します。' : 'この承認で本人への公開は行いません。'}</Alert>}
        {password && <AppTextField type="password" name="password" label="現在のパスワード" required disabled={pending}
          autoComplete="current-password" slotProps={{ htmlInput: { maxLength: 1024 } }}/>}
        <AppButton type="submit" loading={pending} sx={{ minHeight: 44 }}>{step}{publish && 'して本人に公開'}</AppButton>
      </Stack></Box>}
    {(result || progress === 'waiting') && <AppButton variant="outlined" intent="secondary" onClick={() => window.location.reload()}>状況を読み直す</AppButton>}
  </Stack></PageSection>;
}
