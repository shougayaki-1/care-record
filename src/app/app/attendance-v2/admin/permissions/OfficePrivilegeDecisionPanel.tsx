'use client';

import type { ReactNode } from 'react';
import { InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';

const actionLabels = {
  initial: '最初の権限管理責任者を登録',
  replace: '権限管理責任者を交代',
  recover: '権限管理責任者を復旧',
  'end-responsible': '権限管理責任者の指定を終了',
  delegate: '事業所の権限管理を委任',
  'revoke-delegation': '権限管理の委任を失効',
  issue: '事業所の設定閲覧を許可',
  'revoke-grant': '事業所の設定閲覧を失効',
} as const;

export type OfficePrivilegeDecisionView = Readonly<{
  action: keyof typeof actionLabels;
  permission: 'read-office-settings' | null;
  employerLabel: string;
  officeLabel: string;
  recipientLabel: string;
  scopeFrom: string;
  scopeUntil: string;
  validFrom: string;
  validUntil: string;
  reviewExpiresAt: string;
}>;

export type OfficePrivilegeDecisionOutcome = 'review' | 'applied' | 'denied' | 'held' | 'unknown';

const confirmationDeadline = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
});

function Period({ from, until }: Readonly<{ from: string; until: string }>) {
  return <><time dateTime={from}>{from}</time> から <time dateTime={until}>{until}</time> の前日まで</>;
}

export function OfficePrivilegeDecisionPanel({ review, outcome, actions }: Readonly<{
  review?: OfficePrivilegeDecisionView;
  outcome: OfficePrivilegeDecisionOutcome;
  actions?: ReactNode;
}>) {
  const isDelegation = review?.action === 'delegate' || review?.action === 'revoke-delegation';
  return (
    <PageLayout>
      <InnerPageHeader title="勤怠V2の専用権限設定" titleComponent="h1" />
      <PageBody maxWidth="sm">
        {outcome === 'applied' ? (
          <Alert severity="success" role="status">確認した設定を反映しました。個人の勤怠・給与の閲覧、試算、正式出力は変更していません。</Alert>
        ) : outcome === 'unknown' ? (
          <Alert severity="warning">反映結果を確認できません。同じ操作を再実行せず、担当者に反映状況を確認してください。</Alert>
        ) : outcome === 'denied' ? (
          <Alert severity="warning">この操作は利用できません。担当者に確認してください。</Alert>
        ) : outcome === 'held' || !review ? (
          <Alert severity="warning">反映に必要な最新の確認が揃っていません。この画面から操作を続けることはできません。</Alert>
        ) : (
          <Stack spacing={2}>
            <SectionCard>
              <Stack spacing={2}>
                <Typography variant="h6" component="h2">{actionLabels[review.action]}</Typography>
                <Typography variant="body2" color="text.secondary">
                  雇用主が確認した対象と期間です。内容を確認した人だけが、再認証して反映できます。
                </Typography>
                <Box component="dl" sx={{
                  display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'auto minmax(0, 1fr)' },
                  columnGap: 2, rowGap: { xs: 0.5, sm: 1 }, m: 0,
                  '& dd': { m: 0, mb: { xs: 1, sm: 0 }, overflowWrap: 'anywhere' },
                }}>
                  <Typography component="dt" color="text.secondary">雇用主</Typography>
                  <Typography component="dd">{review.employerLabel}</Typography>
                  <Typography component="dt" color="text.secondary">対象の事業所</Typography>
                  <Typography component="dd">{review.officeLabel}</Typography>
                  <Typography component="dt" color="text.secondary">
                    {review.action === 'issue' || review.action === 'revoke-grant' ? '権限の対象者' : '権限管理の担当者'}
                  </Typography>
                  <Typography component="dd">{review.recipientLabel}</Typography>
                  <Typography component="dt" color="text.secondary">変更する範囲</Typography>
                  <Typography component="dd">
                    {review.permission === 'read-office-settings'
                      ? isDelegation ? '事業所の非個人設定の閲覧許可を管理（閲覧権限の付与とは別）' : '事業所の非個人設定の閲覧'
                      : '事業所の専用権限の管理'}
                  </Typography>
                  <Typography component="dt" color="text.secondary">対象期間（日本時間）</Typography>
                  <Typography component="dd"><Period from={review.scopeFrom} until={review.scopeUntil} /></Typography>
                  <Typography component="dt" color="text.secondary">決定された有効期間（日本時間）</Typography>
                  <Typography component="dd"><Period from={review.validFrom} until={review.validUntil} /></Typography>
                  <Typography component="dt" color="text.secondary">確認の期限（日本時間）</Typography>
                  <Typography component="dd"><time dateTime={review.reviewExpiresAt}>{confirmationDeadline.format(new Date(review.reviewExpiresAt))}</time></Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">
                  V1のロール、職員本人の紐付け、個人の勤怠・給与の閲覧、試算、正式出力はこの操作では変更しません。
                </Typography>
              </Stack>
            </SectionCard>
            {actions ?? <Alert severity="info">この決定に使える本人確認方法がありません。内容の確認のみ行えます。</Alert>}
          </Stack>
        )}
      </PageBody>
    </PageLayout>
  );
}
