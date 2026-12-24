'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';

export type OfficeSourceOutcome = 'review' | 'denied' | 'held' | 'unknown' | 'confirmed' | 'applied';

export function ConfirmOfficeSource({ action, stage }: Readonly<{
  stage: 'approve' | 'apply';
  action: (previous: OfficeSourceOutcome, data: FormData) => Promise<OfficeSourceOutcome>;
}>) {
  const [outcome, submit, pending] = useActionState<OfficeSourceOutcome, FormData>(async (previous, data) => {
    if (previous !== 'review') return previous;
    try { return await action(previous, data); } catch { return 'unknown'; }
  }, 'review');
  if (outcome === 'confirmed') return <Alert severity="success">この承認票を承認しました。まだ出典設定は変更されていません。登録担当者が次の確認を行います。</Alert>;
  if (outcome === 'applied') return <Alert severity="success">承認票どおりに出典設定を登録しました。勤務実績・給与は確定していません。</Alert>;
  if (outcome === 'unknown') return <Alert severity="warning">登録結果を確認できません。再送せず、適用版と登録履歴を先に確認してください。</Alert>;
  if (outcome !== 'review') return <Alert severity="warning">登録できませんでした。承認票と権限が現在も有効か、担当者に確認してください。</Alert>;
  return <Stack component="form" action={submit} spacing={2} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
    <input type="hidden" name="intent" value="confirm-office-source" />
    <AppTextField label="現在のパスワード" type="password" name="password" autoComplete="current-password"
      slotProps={{ htmlInput: { maxLength: 1024 } }} required disabled={pending} />
    <AppButton type="submit" loading={pending} sx={{ minHeight: 44 }}>{stage === 'approve' ? '本人確認して、この内容を承認' : '本人確認して、この版を登録'}</AppButton>
  </Stack>;
}
