'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { OfficeGrantCaseOutcome, OfficeGrantCaseView } from './officeGrantCaseWeb';

export type ConfirmOfficeGrantCaseAction = (previous: OfficeGrantCaseOutcome, form: FormData)
  => Promise<Exclude<OfficeGrantCaseOutcome, 'review'>>;

const deadlines = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });

function Period({ from, until }: Readonly<{ from: string; until: string }>) {
  return <><time dateTime={from}>{from}</time> から <time dateTime={until}>{until}</time> の前日まで</>;
}

export function OfficeGrantCaseScreen({ view, confirmAction }: Readonly<{
  view?: OfficeGrantCaseView;
  confirmAction?: ConfirmOfficeGrantCaseAction;
}>) {
  const [outcome, submit, pending] = useActionState<OfficeGrantCaseOutcome, FormData>(async (previous, form) => {
    if (previous !== 'review' || !confirmAction) return previous;
    try { return await confirmAction(previous, form); }
    catch { return 'unknown'; }
  }, view ? 'review' : 'held');
  const permission = view?.permission === 'configure-office-settings' ? '設定変更権限' : '設定閲覧権限';
  const effect = view?.action === 'revoke-grant' ? '取り消し' : '付与';
  const stage = view?.stage === 'review' ? '確認担当者' : '権限管理責任者';

  return (
    <PageLayout>
      <InnerPageHeader title="事業所の設定権限" titleComponent="h1" />
      <PageBody maxWidth="sm">
        {outcome === 'confirmed' ? (
          <Alert severity="success" role="status">確認を記録しました。権限はまだ変更されていません。</Alert>
        ) : outcome === 'applied' ? (
          <Alert severity="success" role="status">{permission}の{effect}を反映しました。</Alert>
        ) : outcome === 'unknown' ? (
          <Alert severity="warning">操作の結果を確認できません。同じ操作をやり直さず、先に担当者へ反映状況を確認してください。</Alert>
        ) : outcome === 'denied' ? (
          <Alert severity="warning">この操作は利用できません。担当者に確認してください。</Alert>
        ) : outcome === 'held' || !view ? (
          <Alert severity="warning">承認票の確認を続けられません。担当者に現在の状態を確認してください。</Alert>
        ) : (
          <Stack spacing={2}>
            <SectionCard>
              <Stack spacing={2}>
                <Typography component="h2" variant="h6">{permission}の{effect}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {view.stage === 'review'
                    ? '対象・権限・期間を確認します。確認だけでは権限は変更されません。'
                    : '別の担当者が確認した内容だけを反映します。内容を変更することはできません。'}
                </Typography>
                <Box component="dl" sx={{
                  display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'auto minmax(0, 1fr)' },
                  columnGap: 2, rowGap: { xs: 0.5, sm: 1 }, m: 0,
                  '& dd': { m: 0, mb: { xs: 1, sm: 0 }, overflowWrap: 'anywhere' },
                }}>
                  <Typography component="dt" color="text.secondary">現在の手順</Typography><Typography component="dd">{stage}</Typography>
                  <Typography component="dt" color="text.secondary">対象の事業所（管理ID）</Typography><Typography component="dd">{view.officeId}</Typography>
                  <Typography component="dt" color="text.secondary">権限の対象者</Typography><Typography component="dd">{view.recipientLabel}</Typography>
                  <Typography component="dt" color="text.secondary">対象期間（日本時間）</Typography>
                  <Typography component="dd"><Period from={view.scopeFrom} until={view.scopeUntil} /></Typography>
                  <Typography component="dt" color="text.secondary">{view.action === 'revoke-grant' ? '取り消す権限の有効期間' : '権限の有効期間'}</Typography>
                  <Typography component="dd"><Period from={view.validFrom} until={view.validUntil} /></Typography>
                  <Typography component="dt" color="text.secondary">確認の期限（日本時間）</Typography>
                  <Typography component="dd"><time dateTime={view.expiresAt}>{deadlines.format(new Date(view.expiresAt))}</time></Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">
                  この手順では設定値そのもの、個人の勤怠・給与の閲覧、試算、正式出力は変更しません。
                </Typography>
              </Stack>
            </SectionCard>
            {confirmAction && view.canReauthenticateWithPassword ? (
              <Box component="form" action={submit} aria-busy={pending} sx={{ minWidth: 0 }}>
                <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
                  <input type="hidden" name="intent" value="confirm-office-grant-case" />
                  <AppTextField type="password" name="password" autoComplete="current-password" required disabled={pending}
                    label="現在のパスワード" slotProps={{ htmlInput: { maxLength: 1024 } }} />
                  <AppButton type="submit" loading={pending}
                    intent={view.stage === 'apply' && view.action === 'revoke-grant' ? 'danger' : 'primary'}>
                    {view.stage === 'review' ? '本人確認して確認を記録' : '本人確認して権限を反映'}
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
