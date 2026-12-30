'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';
import type { ImpactOutcome } from '../impactWeb';

type Props = { action: (previous: ImpactOutcome, form: FormData) => Promise<ImpactOutcome> };
export function ReferImpact({ action }: Readonly<Props>) {
  const [state, submit, pending] = useActionState<ImpactOutcome, FormData>(async (previous, form) => {
    try { return await action(previous, form); } catch { return 'unknown'; }
  }, 'idle');
  if (state === 'referred') return <Alert severity="success">影響範囲と再審査の対象を記録しました。公開や権限の再開は別途確認が必要です。</Alert>;
  if (state !== 'idle') return <Alert severity="warning">
    {state === 'unknown' ? '結果を確認できません。再送せず担当者に照会してください。' : '記録を保留しました。担当権限と最新の対象を確認してください。'}
  </Alert>;
  return <Stack component="form" action={submit} spacing={1.5}>
    <input type="hidden" name="intent" value="refer-impact" />
    <AppTextField type="password" name="password" label="現在のパスワード" required autoComplete="current-password" disabled={pending} />
    <AppButton type="submit" loading={pending}>本人確認して再審査の対象を記録</AppButton>
  </Stack>;
}
