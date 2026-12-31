'use client';
import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';
import type { ActionResult } from '@/types/actionResult';
import { readActionResult } from '@/utils/actionResult';
import type { SetupStatus } from './statementSetup';

export function ApplyButton({ applyAction }:{ applyAction:(data:FormData)=>Promise<ActionResult<SetupStatus>> }) {
  const [result,submit,pending] = useActionState<SetupStatus | null,FormData>(async (prior,form) => {
    if (prior) return prior;
    try { return await readActionResult(applyAction(form)); }
    catch { return 'unknown'; }
  },null);
  if (result) return <Stack spacing={1}>
    <Alert severity={result === 'applied' ? 'success' : 'warning'} role="status">
      {result === 'applied' ? '給与契約の設定を反映しました。' : result === 'held' ? '担当権限と承認済み資料を確認してください。'
        : '結果を確認できません。再送せずに読み直してください。'}
    </Alert>
    <AppButton variant="outlined" onClick={() => window.location.reload()}>設定を読み直す</AppButton>
  </Stack>;
  return <form action={submit}><Stack spacing={1.5}>
    <AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password"
      required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>
    <AppButton type="submit" loading={pending} sx={{minHeight:44}}>この給与契約と初回期間を選択</AppButton>
  </Stack></form>;
}
