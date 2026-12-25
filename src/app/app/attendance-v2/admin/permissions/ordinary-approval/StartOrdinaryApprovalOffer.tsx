'use client';

import { useActionState } from 'react';
import { AppButton } from '@/components/ui';
import { Alert } from '@/components/ui/mui';
import type { OrdinaryApprovalStartOutcome } from './ordinaryApprovalInboxWeb';

export type StartOrdinaryApprovalOfferAction = (prior: OrdinaryApprovalStartOutcome, form: FormData) =>
  Promise<OrdinaryApprovalStartOutcome>;

export function StartOrdinaryApprovalOffer({ action }: Readonly<{ action: StartOrdinaryApprovalOfferAction }>) {
  const [outcome, submit, pending] = useActionState<OrdinaryApprovalStartOutcome, FormData>(async (prior, form) => {
    if (prior !== 'initial') return prior;
    try { return await action(prior, form); } catch { return 'unknown'; }
  }, 'initial');
  if (outcome === 'started') return <Alert severity="success" role="status">
    受付を記録しました。独立確認を待っています。権限や設定はまだ変更していません。
  </Alert>;
  if (outcome !== 'initial') return <Alert severity="warning" role="status">
    {outcome === 'unknown'
      ? '受付結果を確認できません。再送せず、画面を読み直して状態を確認してください。'
      : '今はこの案件を受け付けられません。期限と担当を確認してください。'}
  </Alert>;
  return <form action={submit}>
    <input type="hidden" name="intent" value="start-ordinary-offer" />
    <AppButton type="submit" disabled={pending}
      sx={{ minHeight: { xs: 44, sm: 40 } }}>
      {pending ? '受付中' : '独立確認に回す'}
    </AppButton>
  </form>;
}
