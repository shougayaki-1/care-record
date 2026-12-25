'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Box, Stack } from '@/components/ui/mui';
import { OfficePrivilegeDecisionPanel, type OfficePrivilegeDecisionOutcome, type OfficePrivilegeDecisionView } from './OfficePrivilegeDecisionPanel';

export type ConfirmOfficePrivilegeAction = (prior: OfficePrivilegeDecisionOutcome, data: FormData) => Promise<OfficePrivilegeDecisionOutcome>;

export function OfficePrivilegeDecisionConfirm({ review, confirmAction }: Readonly<{
  review: OfficePrivilegeDecisionView;
  confirmAction: ConfirmOfficePrivilegeAction;
}>) {
  const [outcome, confirm, pending] = useActionState<OfficePrivilegeDecisionOutcome, FormData>(async (previous, data) => {
    if (previous !== 'review') return previous; // queued clicks must not resend
    try { return await confirmAction(previous, data); }
    catch { return 'unknown'; }
  }, 'review');
  return <OfficePrivilegeDecisionPanel review={review} outcome={outcome} actions={
    <Box component="form" action={confirm} sx={{ minWidth: 0 }}>
      <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
        <input type="hidden" name="confirm" value="apply-office-privilege" />
        <AppTextField type="password" name="password" autoComplete="current-password" required disabled={pending}
          label="現在のパスワード" helperText="本人確認を行い、確認した内容を反映します。"
          slotProps={{ htmlInput: { maxLength: 1024 } }} />
        <AppButton type="submit" loading={pending}>本人確認して専用権限の設定を反映</AppButton>
      </Stack>
    </Box>
  } />;
}
