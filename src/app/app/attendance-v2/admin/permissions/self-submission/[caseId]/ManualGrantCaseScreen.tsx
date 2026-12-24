'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { ManualGrantOutcome, ManualGrantView } from './manualGrantCaseWeb';

export type ConfirmManualGrantCaseAction = (previous: ManualGrantOutcome, form: FormData)
  => Promise<Exclude<ManualGrantOutcome, 'review'>>;
const deadline = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });

export function ManualGrantCaseScreen({ initialOutcome, view, confirmAction }: Readonly<{
  initialOutcome?: 'held' | 'confirmed' | 'applied';
  view?: ManualGrantView;
  confirmAction?: ConfirmManualGrantCaseAction;
}>) {
  const [outcome, submit, pending] = useActionState<ManualGrantOutcome, FormData>(async (previous, form) => {
    if (previous !== 'review' || !confirmAction) return previous;
    try { return await confirmAction(previous, form); }
    catch { return 'unknown'; }
  }, initialOutcome ?? (view ? 'review' : 'held'));

  return (
    <PageLayout>
      <InnerPageHeader title="本人の初回勤怠提出権限" titleComponent="h1" />
      <PageBody maxWidth="sm">
        {outcome === 'confirmed' ? (
          <Alert severity="success" role="status">確認を記録しました。権限はまだ変更されていません。</Alert>
        ) : outcome === 'applied' ? (
          <Alert severity="success" role="status">{view?.operation === 'issue' ? '提出権限を付与しました。' :
            view?.operation === 'revoke' ? '提出権限を取り消しました。' : 'この案件の権限変更は反映済みです。'}</Alert>
        ) : outcome === 'unknown' ? (
          <Alert severity="warning">操作の結果を確認できません。同じ操作を繰り返さず、先に担当者へ反映状況を確認してください。</Alert>
        ) : outcome === 'denied' ? (
          <Alert severity="warning">この操作は利用できません。担当者に確認してください。</Alert>
        ) : outcome === 'held' || !view ? (
          <Alert severity="warning">この案件の確認を続けられません。担当者に現在の状態を確認してください。</Alert>
        ) : (
          <Stack spacing={2}>
            <SectionCard>
              <Stack spacing={2}>
                <Typography component="h2" variant="h6">{view.operation === 'issue' ? '提出権限を付与する' : '提出権限を取り消す'}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {view.stage === 'review'
                    ? '独立した確認担当者の手順です。確認だけでは権限は変更されません。'
                    : '権限管理責任者の手順です。別の担当者が確認した内容だけを反映します。'}
                </Typography>
                <Box component="dl" sx={{
                  display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'auto minmax(0, 1fr)' },
                  columnGap: 2, rowGap: { xs: 0.5, sm: 1 }, m: 0,
                  '& dd': { m: 0, mb: { xs: 1, sm: 0 }, overflowWrap: 'anywhere' },
                }}>
                  <Typography component="dt" color="text.secondary">配属先の事業所</Typography><Typography component="dd">{view.officeLabel}</Typography>
                  <Typography component="dt" color="text.secondary">提出権限の対象者</Typography><Typography component="dd">{view.workerLabel}</Typography>
                  <Typography component="dt" color="text.secondary">対象期間（日本時間）</Typography>
                  <Typography component="dd"><time dateTime={view.scopeFrom}>{view.scopeFrom}</time> から <time dateTime={view.scopeUntil}>{view.scopeUntil}</time> の前日まで</Typography>
                  <Typography component="dt" color="text.secondary">確認の期限（日本時間）</Typography>
                  <Typography component="dd"><time dateTime={view.expiresAt}>{deadline.format(new Date(view.expiresAt))}</time></Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">
                  この案件の雇用・配属に紐づく、本人が手入力で初回提出するための権限だけを扱います。勤怠の閲覧・訂正・承認や給与の権限は変更しません。
                </Typography>
              </Stack>
            </SectionCard>
            {confirmAction && view.canReauthenticateWithPassword ? (
              <Box component="form" action={submit} aria-busy={pending} sx={{ minWidth: 0 }}>
                <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
                  <input type="hidden" name="intent" value="confirm-manual-initial-grant" />
                  <AppTextField type="password" name="password" autoComplete="current-password" required disabled={pending}
                    label="現在のパスワード" slotProps={{ htmlInput: { maxLength: 1024 } }} />
                  <AppButton type="submit" loading={pending}
                    intent={view.stage === 'apply' && view.operation === 'revoke' ? 'danger' : 'primary'}>
                    {view.stage === 'review' ? '本人確認して確認を記録' :
                      view.operation === 'issue' ? '本人確認して提出権限を付与' : '本人確認して提出権限を取り消す'}
                  </AppButton>
                </Stack>
              </Box>
            ) : <Alert severity="info">このアカウントではパスワードによる本人確認を利用できません。内容の確認のみ行えます。</Alert>}
          </Stack>
        )}
      </PageBody>
    </PageLayout>
  );
}
