'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';

export function ClockCorrectionForm({ send }: {
  send: (previous: 'idle' | 'held', form: FormData) => Promise<'idle' | 'held'>;
}) {
  const [state, submit, pending] = useActionState(send, 'idle');
  return <form action={submit}><Stack spacing={1.5}>
    <AppTextField type="time" name="end" label="訂正する退勤時刻（日本時間）" required
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { step: 1 } }} />
    <AppTextField name="reason" label="退勤時刻の確認理由" required
      slotProps={{ htmlInput: { maxLength: 500 } }} />
    <AppButton disabled={pending} type="submit">退勤時刻の確認を申請</AppButton>
    {state === 'held' && <Alert severity="warning">受付を確認できません。対象日を再表示し、打刻、申請状況と入力時刻を確認してください。</Alert>}
  </Stack></form>;
}
