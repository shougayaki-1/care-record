'use client';

import { useActionState, useEffect, useRef } from 'react';
import type { ActionResult } from '@/types/actionResult';
import { readActionResult } from '@/utils/actionResult';
import { AppButton, AppTextField, PageSection } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { PayrollVerificationView, VerificationReceipt } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerification';
import type { PayrollVerificationResult } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationWeb';

const actions = {
  review: '算定根拠を確認する', finalize: '検証用の算定結果を確定する',
  release: '検証用CSVの発行を承認する', issue: '検証用CSVを発行する', retrieve: '発行済みの検証用CSVを取得する',
};
const labels = {
  review: '算定根拠を確認', finalize: '算定結果を確定', release: '発行を承認', issue: '検証用CSVを発行', retrieve: '検証用CSVを取得',
};
const names = { review: '根拠の確認', finalize: '算定結果の確定', release: '発行の承認', issue: 'CSVの発行', retrieve: 'CSVの取得' };
const messages = {
  reviewed: '確認を記録しました。別の担当者が算定結果を確定します。',
  finalized: '検証用の算定結果を確定しました。出力には別の担当者の承認が必要です。',
  released: '検証用CSVの発行を承認しました。発行担当者が引き継ぎます。',
  issued: '検証用CSVを発行しました。取得担当者がダウンロードできます。',
  downloaded: '検証用CSVのダウンロードを開始しました。',
  held: '処理を保留しました。権限、本人確認、期限と最新の算定根拠を確認してください。',
  unknown: '操作結果を確認できません。再送せず、現在の記録を担当者と確認してください。',
};
const signed = new Intl.NumberFormat('ja-JP', { signDisplay: 'exceptZero' });
type ActionState = Readonly<{ status: keyof typeof messages | 'idle'; receipt?: VerificationReceipt }>;

function download(csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'care-record-nonpayment-verification.csv';
    link.click();
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function PayrollVerification({ view, reference, submitAction }: Readonly<{
  view: PayrollVerificationView; reference: string; submitAction: (form: FormData) => Promise<ActionResult<PayrollVerificationResult>>;
}>) {
  const { stage, progress, correction, outputSummary } = view;
  const [{ status: state, receipt }, submit, pending] = useActionState<ActionState, FormData>(async (prior, form) => {
    if (prior.status !== 'idle') return prior;
    try {
      const result = await readActionResult(submitAction(form));
      if (result.status !== 'download') return { status: result.status };
      if (stage !== 'retrieve' || result.receipt?.documentKind !== outputSummary?.documentKind
        || result.receipt?.sealVersion !== outputSummary?.sealVersion
        || result.receipt?.overtimeSeconds !== outputSummary?.overtimeSeconds) return { status: 'unknown' };
      download(result.csv);
      return { status: 'downloaded', receipt: result.receipt };
    } catch { return { status: 'unknown' }; }
  }, { status: 'idle' });
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state !== 'idle') result.current?.focus(); }, [state]);
  const password = stage !== 'issue' && stage !== 'retrieve';
  const warning = state === 'held' || state === 'unknown';
  return <PageSection component="section"><Stack spacing={1.5}>
    <Typography component="h2" variant="h6">内部算定の検証手続き</Typography>
    <Typography sx={{ overflowWrap: 'anywhere' }}>対象の照合番号 {reference} が担当一覧と一致することを確認してください。</Typography>
    <Typography>今回の担当は{names[stage]}です。</Typography>
    <Alert severity="info">合成データでの検証専用です。正式な給与や支払には使えません。勤怠締め版 {view.sealVersion} の根拠を各段階で照合します。</Alert>
    {outputSummary && <Typography sx={{ overflowWrap: 'anywhere' }}>
      検証用CSVの形式 {outputSummary.documentKind}。時間外合計 {outputSummary.overtimeSeconds} 秒は日超過と追加の週超過の合計です。月60時間を超えた分もこの中に含みます。
    </Typography>}
    {view.kind === 'adjustment' && <Alert severity="warning">直前の発行済み明細を基準に、訂正前後の差額だけを出力します。過去の差額は加算しません。支払や相殺は行いません。</Alert>}
    {view.kind === 'replacement' && <Alert severity="info">この月は未発行です。再確認後の算定結果だけを出力します。</Alert>}
    {correction && <Typography>
      {'adjacentDays' in correction
        ? `当月の締め版を保ったまま再確認した月外の勤務日 ${correction.adjacentDays.join('、')}。`
        : 'changedDays' in correction
        ? `当月の勤怠締めで訂正した日（全${correction.changedDays.length}日） ${correction.changedDays.join('、')}。`
        : `当月の勤怠締めで訂正した日 ${correction.changedDay}。`}
      月全体で前回から実働 {signed.format(correction.secondsDifference)} 秒、
      支給額 {signed.format(correction.yenDifference)} 円の差があります。
      月をまたぐ週の時間外を計算するときは、前後の月の確認済み実働も照合します。
    </Typography>}
    {state !== 'idle' ? <>
      <Alert ref={result} tabIndex={-1} severity={warning ? 'warning' : 'success'} role={warning ? 'alert' : 'status'}>{messages[state]}</Alert>
      {receipt && <Typography sx={{ overflowWrap: 'anywhere' }}>
        取得したCSVの確定明細ID {receipt.recordId}、勤怠締め版 {receipt.sealVersion}、時間外合計 {receipt.overtimeSeconds} 秒を照合してください。
      </Typography>}
      <AppButton variant="outlined" intent="secondary" onClick={() => window.location.reload()}>状況を読み直す</AppButton>
    </> : progress !== 'pending' ? <Typography role="status">
      担当の{names[stage]}は{progress === 'waiting' ? '前の手続きの完了待ちです。' : '完了しています。'}
    </Typography> : password && !view.canReauthenticateWithPassword ?
      <Alert severity="warning">この手続きにはパスワードによる本人確認が必要です。</Alert> :
      <Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
        {password && <AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password"
          required disabled={pending} slotProps={{ htmlInput: { maxLength: 1024 } }} />}
        <AppButton type="submit" loading={pending} aria-label={actions[stage]} sx={{ minHeight: 44 }}>{labels[stage]}</AppButton>
      </Stack></Box>}
  </Stack></PageSection>;
}
