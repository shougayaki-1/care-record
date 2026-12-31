'use client';

import { useActionState } from 'react';
import { useRouter } from 'next/navigation';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';

type Purpose = 'disclosure' | 'inquiry' | 'correction';
const labels: Record<Purpose, string> = {
  disclosure: '本人情報の開示を依頼', inquiry: '訂正方法の案内を依頼', correction: 'この日の訂正を申請',
};

const receiptLabels = { disclosure: '開示依頼', inquiry: '案内の依頼', correction: '訂正申請' };

export function FormerRequest({ purpose, send }: {
  purpose: Purpose;
  send: (form: FormData) => Promise<string | null>;
}) {
  const router = useRouter();
  const [result, action, pending] = useActionState<string | null, FormData>(async (_, form) => {
    try { return await send(form); }
    catch { return null; }
    finally { router.refresh(); }
  }, '');
  if (result === null) return <Alert severity="warning">受付を確認できませんでした。窓口と対象日を確認してください。</Alert>;
  if (result) return <Alert severity="success">
    <Typography sx={{ overflowWrap: 'anywhere' }}>{receiptLabels[purpose]}を受け付けました。受付番号　{result}</Typography>
  </Alert>;
  return <form action={action}><Stack spacing={1.5}>
    <input name="purpose" type="hidden" value={purpose} />
    {purpose === 'correction' && <AppTextField type="date" name="day" required label="訂正対象日"
      slotProps={{ inputLabel: { shrink: true } }} />}
    <AppButton type="submit" variant="outlined" loading={pending}>{labels[purpose]}</AppButton>
  </Stack></form>;
}
