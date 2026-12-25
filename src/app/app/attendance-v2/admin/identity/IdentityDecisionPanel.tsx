'use client';

import { useActionState, type ReactNode } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';

export type IdentityDecisionView = Readonly<{
  operation: 'register' | 'rebind';
  legacyStaffDisplay: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
}>;

export type IdentityDecisionOutcome = 'idle' | 'unavailable' | 'applied' | 'unknown';

type ApplyAction = (prior: IdentityDecisionOutcome, data: FormData) => Promise<IdentityDecisionOutcome>;

const operationLabel = { register: '勤怠V2の本人紐付けを登録', rebind: '勤怠V2の本人紐付けを変更' } as const;

function IdentityDecisionLayout({ decision, outcome, actions }: Readonly<{
  decision: IdentityDecisionView;
  outcome: IdentityDecisionOutcome;
  actions: ReactNode;
}>) {
  return (
    <PageLayout>
      <InnerPageHeader title="勤怠V2の本人・配属設定" titleComponent="h1" />
      <PageBody maxWidth="sm">
        {outcome === 'applied' ? (
          <Alert severity="success" role="status">確認した本人紐付けを反映しました。専用権限はこの操作では付与されません。</Alert>
        ) : outcome === 'unknown' ? (
          <Alert severity="warning">反映結果を確認できません。同じ操作を再実行せず、担当者に反映状況を確認してください。</Alert>
        ) : outcome === 'unavailable' ? (
          <Alert severity="warning">この操作は利用できません。担当者に確認してください。</Alert>
        ) : (
          <Stack spacing={2}>
            <SectionCard>
              <Stack spacing={2}>
                <Typography variant="h6" component="h2">{operationLabel[decision.operation]}</Typography>
                <Typography variant="body2" color="text.secondary">
                  確認済みの内容です。職員と適用期間を確認し、一致しない場合は反映しないでください。
                </Typography>
                <Box component="dl" sx={{
                  display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'auto minmax(0, 1fr)' },
                  columnGap: 2, rowGap: { xs: 0.5, sm: 1 }, m: 0,
                  '& dd': { m: 0, mb: { xs: 1, sm: 0 }, overflowWrap: 'anywhere' },
                }}>
                  <Typography component="dt" color="text.secondary">名簿の職員</Typography>
                  <Typography component="dd">{decision.legacyStaffDisplay}</Typography>
                  <Typography component="dt" color="text.secondary">適用期間（日本時間）</Typography>
                  <Typography component="dd">
                    <time dateTime={decision.effectiveFrom}>{decision.effectiveFrom}</time> から
                    {decision.effectiveUntil
                      ? <> <time dateTime={decision.effectiveUntil}>{decision.effectiveUntil}</time> の前日まで</>
                      : '（終了日なし）'}
                  </Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">
                  提供記録の名簿・既存の提供記録・専用権限はこの画面では変更しません。
                </Typography>
              </Stack>
            </SectionCard>
            {actions}
          </Stack>
        )}
      </PageBody>
    </PageLayout>
  );
}


function ConfirmIdentityDecision({ decision, applyAction }: Readonly<{
  decision: IdentityDecisionView;
  applyAction: ApplyAction;
}>) {
  const [outcome, submit, pending] = useActionState<IdentityDecisionOutcome, FormData>(async (previous, data) => {
    if (previous !== 'idle') return previous; // queued clicks must not resend
    try { return await applyAction(previous, data); }
    catch { return 'unknown'; }
  }, 'idle');
  return <IdentityDecisionLayout decision={decision} outcome={outcome} actions={
    <Box component="form" action={submit} sx={{ minWidth: 0 }}>
      <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
        <input type="hidden" name="confirm" value="apply-identity" />
        <AppTextField type="password" name="password" autoComplete="current-password"
          label="現在のパスワード" required disabled={pending}
          helperText="本人確認を行い、確認した内容を反映します。"
          slotProps={{ htmlInput: { maxLength: 1024 } }} />
        <AppButton type="submit" loading={pending}>本人確認して本人紐付けを反映</AppButton>
      </Stack>
    </Box>
  } />;
}

export function IdentityDecisionPanel({ decision, applyAction }: Readonly<{
  decision: IdentityDecisionView;
  applyAction?: ApplyAction;
}>) {
  return applyAction
    ? <ConfirmIdentityDecision decision={decision} applyAction={applyAction} />
    : <IdentityDecisionLayout decision={decision} outcome="idle" actions={
      <Alert severity="info">この決定に使える本人確認方法がありません。内容の確認のみ行えます。</Alert>
    } />;
}
