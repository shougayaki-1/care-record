'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { InitialSetupCaseView } from './InitialSetupCaseView';

export type SetupModeDecisionView = Readonly<{ action: 'start' | 'finish'; organizationLabel: string; reviewExpiresAt: string }>;
export type SetupModeOutcome = 'ready' | 'held' | 'denied' | 'started' | 'finished' | 'unknown';

export type SetupModeConfirmAction = (prior: SetupModeOutcome, data: FormData) => Promise<SetupModeOutcome>;

const modeAction = {
  start: { heading: '初期設定だけを開始', intent: 'start-setup-only', confirm: '本人確認して初期設定だけを開始',
    description: 'この事業所では、許可された担当者が初期設定の案件だけを扱える状態になります。通常運用は開始しません。' },
  finish: { heading: '初期設定を終了', intent: 'finish-setup-only', confirm: '本人確認して初期設定を終了',
    description: 'この事業所で新しい初期設定を行えなくします。これまでに登録した内容は保持し、通常運用は開始しません。' },
} as const;

const deadline = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
});

function SetupModeLayout({ decision, result, children }: Readonly<{
  decision: SetupModeDecisionView;
  result: SetupModeOutcome;
  children: React.ReactNode;
}>) {
  if (result === 'denied' || result === 'held' || result === 'unknown') return <InitialSetupCaseView outcome={result} />;
  const operation = modeAction[decision.action];
  return (
    <PageLayout component="main" sx={{ minHeight: '100dvh', height: 'auto' }}>
      <InnerPageHeader title="勤怠V2の初期設定" titleComponent="h1" />
      <PageBody maxWidth="sm">
        {result === 'started' ? <Alert severity="success" role="status">初期設定専用の状態に変更しました。通常運用は開始していません。</Alert>
          : result === 'finished' ? <Alert severity="success" role="status">初期設定を終了しました。登録内容は保持し、通常運用は開始していません。</Alert>
          : <Stack spacing={2}>
            <SectionCard>
              <Stack spacing={1.5}>
                <Typography component="h2" variant="h6">{operation.heading}</Typography>
                <Typography sx={{ overflowWrap: 'anywhere' }}>事業所：{decision.organizationLabel}</Typography>
                <Typography color="text.secondary">{operation.description}</Typography>
                <Typography color="text.secondary">
                  確認の期限（日本時間）：<time dateTime={decision.reviewExpiresAt}>{deadline.format(new Date(decision.reviewExpiresAt))}</time>
                </Typography>
              </Stack>
            </SectionCard>
            {children}
          </Stack>}
      </PageBody>
    </PageLayout>
  );
}

function ConfirmSetupModeDecision({ decision, confirmAction }: Readonly<{
  decision: SetupModeDecisionView;
  confirmAction: SetupModeConfirmAction;
}>) {
  const [state, submit, pending] = useActionState<SetupModeOutcome, FormData>(async (previous, data) => {
    if (previous !== 'ready') return previous;
    try { return await confirmAction(previous, data); }
    catch { return 'unknown'; }
  }, 'ready');
  const operation = modeAction[decision.action];
  return <SetupModeLayout decision={decision} result={state}>
    <Box component="form" action={submit} sx={{ minWidth: 0 }}>
      <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
        <input type="hidden" name="confirm" value={operation.intent} />
        <AppTextField type="password" name="password" autoComplete="current-password" required disabled={pending}
          label="現在のパスワード" slotProps={{ htmlInput: { maxLength: 1024 } }} />
        <AppButton type="submit" loading={pending}>{operation.confirm}</AppButton>
      </Stack>
    </Box>
  </SetupModeLayout>;
}

export function InitialSetupModeDecision({ decision, confirmAction }: Readonly<{
  decision: SetupModeDecisionView;
  confirmAction?: SetupModeConfirmAction;
}>) {
  return confirmAction
    ? <ConfirmSetupModeDecision decision={decision} confirmAction={confirmAction} />
    : <SetupModeLayout decision={decision} result="ready">
      <Alert severity="info">この決定に使える本人確認方法がありません。内容の確認のみ行えます。</Alert>
    </SetupModeLayout>;
}
