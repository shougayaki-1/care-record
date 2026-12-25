'use client';

import { useActionState } from 'react';
import { AppButton } from '@/components/ui';
import { Alert } from '@/components/ui/mui';
import type { PrepareOutcome } from '../additionalIdentityWeb';

export type PrepareIdentityTaskAction = (previous: PrepareOutcome, data: FormData) => Promise<PrepareOutcome>;

export function PrepareIdentityTask({ action }: { action: PrepareIdentityTaskAction }) {
  const [state, submit, pending] = useActionState<PrepareOutcome, FormData>(async (previous, data) => {
    if (previous.state !== 'idle') return previous;
    try { return await action(previous, data); }
    catch { return { state: 'unknown' }; }
  }, { state: 'idle' });
  if (state.state === 'prepared') return <AppButton
    href={'/app/attendance-v2/admin/identity/additional/sign/' + state.caseId}>署名画面を開く</AppButton>;
  if (state.state === 'unknown' || state.state === 'unavailable') return <Alert severity="warning">
    {state.state === 'unknown' ? '記録結果が確認できません。同じ操作を再実行せず、一覧を読み直してください。'
      : '担当案件を確認できません。現在の一覧を読み直してください。'}
  </Alert>;
  return <form action={submit}>
    <input name="intent" type="hidden" value="prepare-case" />
    <AppButton type="submit" loading={pending}>署名の準備をする</AppButton>
  </form>;
}
