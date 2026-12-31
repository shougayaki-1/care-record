'use client';

import { useActionState, useEffect, useRef } from 'react';
import type { ActionResult } from '@/types/actionResult';
import { readActionResult } from '@/utils/actionResult';
import { AppButton, AppTextField, PageSection } from '@/components/ui';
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

export function StatementActionPanel({ action, submitAction }: {
  action: StatementAction;
  submitAction(form: FormData): Promise<ActionResult<StatementResult>>;
}) {
  const { stage, progress, publish } = action;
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
          link.download = 'care-record-statement.csv';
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
    <Typography component="h2" variant="h6">{steps[stage]}</Typography>
    {result ? <Alert ref={feedback} tabIndex={-1} severity={result.success ? 'success' : 'warning'}
      role={result.success ? 'status' : 'alert'} sx={{ overflowWrap: 'anywhere' }}>{result.message}</Alert>
      : progress !== 'pending' ? <Typography role="status">{progress === 'waiting' ? '前の手続きの完了を待っています。' : '担当の手続きは完了しました。'}</Typography>
      : password && !action.canReauthenticateWithPassword ? <Alert severity="warning">パスワードでの本人確認が必要です。</Alert>
      : <Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
        {stage === 'release' && <Alert severity="info">{publish ? '発行承認と同時に、この確定版を職員本人へ公開します。' : 'この承認で本人への公開は行いません。'}</Alert>}
        {password && <AppTextField type="password" name="password" label="現在のパスワード" required disabled={pending}
          autoComplete="current-password" slotProps={{ htmlInput: { maxLength: 1024 } }}/>}
        <AppButton type="submit" loading={pending} sx={{ minHeight: 44 }}>{steps[stage]}{publish && 'して本人に公開'}</AppButton>
      </Stack></Box>}
    {(result || progress === 'waiting') && <AppButton variant="outlined" intent="secondary" onClick={() => window.location.reload()}>状況を読み直す</AppButton>}
  </Stack></PageSection>;
}
