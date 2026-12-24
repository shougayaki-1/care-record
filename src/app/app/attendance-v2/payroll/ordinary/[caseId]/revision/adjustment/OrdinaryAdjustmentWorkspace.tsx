'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { OrdinaryAdjustmentActionReply, OrdinaryAdjustmentView } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollAdjustmentWeb';

export type AdjustmentActions =
  (operation: 'approve' | 'issue' | 'retrieve', form: FormData) => Promise<OrdinaryAdjustmentActionReply>;
type Outcome = Exclude<OrdinaryAdjustmentActionReply['status'], 'download'> | 'download-started' | 'idle';
const jp = new Intl.NumberFormat('ja-JP', { signDisplay: 'exceptZero' });
const message = {
  released: '検証用差額CSVの発行を承認しました。発行・取得は行っていません。',
  issued: '検証用差額CSVを発行しました。取得には別の権限が必要です。',
  'download-started': '検証用差額CSVのダウンロードを開始しました。',
  held: '根拠や権限の状態が変わりました。現在の状態を確認してください。',
  denied: 'この操作は利用できません。権限と現在の状態を確認してください。',
  unknown: '結果を確認できません。操作を繰り返す前に担当者と確認してください。',
};
function download(csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = 'care-record-payroll-adjustment-NON-PAYMENT-verification.csv';
    a.click();
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function OrdinaryAdjustmentWorkspace({ view, action }: Readonly<{
  view: OrdinaryAdjustmentView;
  action?: AdjustmentActions;
}>) {
  const [state, submit, pending] = useActionState<Outcome, FormData>(async (prior, form) => {
    if (!action || prior !== 'idle') return prior;
    const operation = form.get('operation');
    if (operation !== 'approve' && operation !== 'issue' && operation !== 'retrieve') return 'denied';
    try {
      const result = await action(operation, form);
      if (result.status !== 'download') return result.status;
      download(result.csv);
      return 'download-started';
    } catch { return 'unknown'; }
  }, 'idle');
  const failure = state === 'held' || state === 'unknown' || state === 'denied';
  const current = view.status === 'ready' ? view : null;
  const approval = current?.approval;
  return <PageLayout>
    <InnerPageHeader title="訂正後の給与差額CSV（検証専用）" titleComponent="h1" />
    <PageBody maxWidth="sm">
      <Stack spacing={2}>
        <Alert severity="warning">合成データの差額検証専用です。給与支払、振込、精算、取込には使用できません。旧明細が支払済みであることも示しません。</Alert>
        {view.status === 'held'
          ? <Alert severity="info">新旧の締め版、給与確定、または権限が揃っていません。差額をゼロとして扱いません。</Alert>
          : null}
        {approval ? <SectionCard><Stack spacing={1}>
          <Typography component="h2" variant="h6">{approval.periodStart.slice(0, 7)}（日本時間）</Typography>
          <Typography>勤怠締め版：{approval.priorCloseVersion} → {approval.attendanceCloseVersion}</Typography>
          <Typography>時給設定版：{approval.rateRevision}</Typography>
          <Typography>実働時間差：{jp.format(approval.workedSecondsDifference)} 秒</Typography>
          <Typography>控除前総支給の差額：{jp.format(approval.grossYenDifference)} 円</Typography>
        </Stack></SectionCard> : null}
        {state !== 'idle'
          ? <>
            <Alert severity={failure ? 'warning' : 'success'} role={failure ? 'alert' : 'status'}>{message[state]}</Alert>
            {state !== 'unknown' ? <AppButton onClick={() => window.location.reload()}>状態を読み直す</AppButton> : null}
          </>
          : current && action ? <Stack spacing={2}>
            {approval ? <Box component="form" action={submit} aria-busy={pending}>
              <input type="hidden" name="operation" value="approve" />
              <Stack spacing={1.5}>
                <AppTextField type="password" name="password" autoComplete="current-password" label="現在のパスワード"
                  required disabled={pending} slotProps={{ htmlInput: { maxLength: 1024 } }} />
                <AppButton type="submit" loading={pending}>検証用差額CSVの発行を承認</AppButton>
              </Stack>
            </Box> : null}
            {current.canIssue ? <Box component="form" action={submit} aria-busy={pending}>
              <input type="hidden" name="operation" value="issue" />
              <AppButton type="submit" loading={pending}>検証用差額CSVを発行</AppButton>
            </Box> : null}
            {current.canRetrieve ? <Box component="form" action={submit} aria-busy={pending}>
              <input type="hidden" name="operation" value="retrieve" />
              <AppButton type="submit" loading={pending}>発行済みの検証用差額CSVを取得</AppButton>
            </Box> : null}
            {!approval && !current.canIssue && !current.canRetrieve
              ? <Typography variant="body2">現在、この権限で行える操作はありません。</Typography> : null}
          </Stack> : null}
      </Stack>
    </PageBody>
  </PageLayout>;
}
