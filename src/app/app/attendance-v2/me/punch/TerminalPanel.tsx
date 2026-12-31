'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';

type Outcome = 'idle' | 'held';
export function TerminalPanel({ submit }: { submit: (state: Outcome, data: FormData) => Promise<Outcome> }) {
  const [state, action, pending] = useActionState(submit, 'idle');
  return <form action={action}><Stack spacing={2}>
    <Typography component="h2" variant="h6">共用端末の本人確認</Typography>
    <Typography>ご自身のアカウントで出勤・退勤を選んでください。端末を次の方に渡す前にログアウトしてください。</Typography>
    <AppButton href="/api/auth/recover">利用を終えてログアウトに進む</AppButton>
    <input type="hidden" name="attest" value="yes" />
    <AppTextField type="password" autoComplete="off" label="現在のパスワード" name="password" required
      disabled={pending} slotProps={{ htmlInput: { maxLength: 1024 } }} />
    <AppButton type="submit" name="kind" value="clock_in" disabled={pending}>本人確認して出勤</AppButton>
    <AppButton type="submit" name="kind" value="clock_out" disabled={pending}>本人確認して退勤</AppButton>
    {state === 'held' && <Typography role="alert">受付を確認できません。履歴を再読し、担当者に確認してください。</Typography>}
  </Stack></form>;
}
