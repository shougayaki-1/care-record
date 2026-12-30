'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';

type Result = 'ready' | 'applied' | 'unknown';
export function ConfirmAuthority({ apply }: { apply: (form: FormData) => Promise<boolean> }) {
  const [state, confirm, pending] = useActionState<Result, FormData>(async (previous, data) => {
    if (previous !== 'ready') return previous;
    try { return await apply(data) ? 'applied' : 'unknown'; }
    catch { return 'unknown'; }
  }, 'ready');
  if (state === 'applied') return <Alert severity="success">決裁を反映しました。</Alert>;
  if (state === 'unknown') return <Alert severity="warning">
    反映を確認できませんでした。再送せず、一覧を開き直して決裁の状態を確認してください。
  </Alert>;
  return <form action={confirm}><Stack spacing={2}>
    <AppTextField type="password" name="password" autoComplete="current-password" required disabled={pending}
      label="現在のパスワード" slotProps={{ htmlInput: { maxLength: 1024 } }} />
    <AppButton type="submit" name="confirm" value="yes" loading={pending}>本人確認してこの決裁を反映</AppButton>
  </Stack></form>;
}
