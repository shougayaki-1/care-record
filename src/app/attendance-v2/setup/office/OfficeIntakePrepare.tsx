'use client';

import { useActionState } from 'react';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { InitialSetupCaseView } from '../InitialSetupCaseView';
import type { OfficeIntakeView, PrepareOfficeIntakeOutcome } from './setupOfficeInboxWeb';

export type PrepareOfficeIntakeAction = (prior: PrepareOfficeIntakeOutcome, data: FormData) => Promise<PrepareOfficeIntakeOutcome>;

const deadline = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
});

export function OfficeIntakePrepare({ view, prepareAction }: Readonly<{
  view: OfficeIntakeView; prepareAction: PrepareOfficeIntakeAction;
}>) {
  const [result, submit, pending] = useActionState<PrepareOfficeIntakeOutcome, FormData>(async (previous, data) => {
    if (previous !== 'ready') return previous;
    try { return await prepareAction(previous, data); }
    catch { return 'unknown'; }
  }, 'ready');
  if (result !== 'ready' && result !== 'prepared') return <InitialSetupCaseView outcome={result} />;
  return <PageLayout component="main" sx={{ minHeight: '100dvh', height: 'auto' }}>
    <InnerPageHeader title="勤怠V2の初期設定" titleComponent="h1" />
    <PageBody maxWidth="sm">
      {result === 'prepared' ? <Alert severity="success" role="status">確認案件を開始しました。別の人による確認が必要です。初期設定はまだ登録していません。</Alert>
        : <Stack spacing={2}>
          <SectionCard>
            <Stack spacing={1.5}>
              <Typography component="h2" variant="h6">事業所の初期設定の確認を始める</Typography>
              <Typography sx={{ overflowWrap: 'anywhere' }}>雇用主：{view.employerLabel}</Typography>
              <Typography sx={{ overflowWrap: 'anywhere' }}>事業所：{view.officeLabel}</Typography>
              <Typography sx={{ overflowWrap: 'anywhere' }}>初回責任者の候補：{view.subjectLabel}</Typography>
              <Typography color="text.secondary">設定の終了日（含まない）：<time dateTime={view.validUntil}>{view.validUntil}</time></Typography>
              <Typography color="text.secondary">
                確認の期限（日本時間）：<time dateTime={view.deadlineAt}>{deadline.format(new Date(view.deadlineAt))}</time>
              </Typography>
              <Typography variant="body2" color="text.secondary">この操作は確認案件を作るだけです。権限の付与や通常運用の開始は行いません。</Typography>
            </Stack>
          </SectionCard>
          <Box component="form" action={submit}>
            <input type="hidden" name="confirm" value="prepare-office-intake" />
            <AppButton type="submit" loading={pending}>表示された案件の確認を開始</AppButton>
          </Box>
        </Stack>}
    </PageBody>
  </PageLayout>;
}
