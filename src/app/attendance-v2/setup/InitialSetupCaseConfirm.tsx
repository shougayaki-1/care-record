'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Box, Stack } from '@/components/ui/mui';
import { InitialSetupCaseView, type InitialSetupCaseOutcome, type InitialSetupCaseSummary } from './InitialSetupCaseView';

export type InitialSetupConfirmAction = (prior: InitialSetupCaseOutcome, data: FormData) => Promise<InitialSetupCaseOutcome>;

const intent = {
  review: { value: 'confirm-setup-review', label: '本人確認して確認結果を記録' },
  register: { value: 'register-setup-case', label: '本人確認して初期設定を登録' },
  designate: { value: 'designate-initial-responsible', label: '本人確認して初回責任者を指定' },
} as const;

/** Mount only when the server has locked this exact purpose, actor, scope and
 * proof, and confirms the current account has the supported password method.
 */
export function InitialSetupCaseConfirm({ summary, confirmAction }: Readonly<{
  summary: InitialSetupCaseSummary;
  confirmAction: InitialSetupConfirmAction;
}>) {
  const [state, submit, pending] = useActionState<InitialSetupCaseOutcome, FormData>(async (previous, data) => {
    if (previous !== 'ready') return previous;
    try { return await confirmAction(previous, data); }
    catch { return 'unknown'; }
  }, 'ready');
  const requested = intent[summary.stage];
  return <InitialSetupCaseView outcome={state} summary={summary} action={
    <Box component="form" action={submit} sx={{ minWidth: 0 }}>
      <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
        <input type="hidden" name="confirm" value={requested.value} />
        <AppTextField type="password" name="password" autoComplete="current-password" required disabled={pending}
          label="現在のパスワード" slotProps={{ htmlInput: { maxLength: 1024 } }} />
        <AppButton type="submit" loading={pending}>{requested.label}</AppButton>
      </Stack>
    </Box>
  } />;
}
