'use client';

import { useState } from 'react';
import { AppButton } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';

export function SignOrder({ sign }: { sign: () => Promise<boolean> }) {
  const [state, change] = useState<'ready' | 'confirm' | 'saving' | 'saved' | 'held'>('ready');
  async function apply() {
    if (state !== 'confirm') return;
    change('saving');
    try { change(await sign() ? 'saved' : 'held'); }
    catch { change('held'); }
  }
  if (state === 'saved') return <Alert severity="success">署名を記録しました。提出と最終承認は別途確認してください。</Alert>;
  if (state === 'held') return <Alert severity="warning">署名の完了を確認できません。対象日を開き直してください。</Alert>;
  if (state === 'ready') return <AppButton onClick={() => change('confirm')}>この内容を確認</AppButton>;
  return <Stack spacing={1}>
    <Alert severity="info">勤務と休憩の各区間、対象者、決裁の根拠を確認して署名します。</Alert>
    <AppButton disabled={state === 'saving'} onClick={apply}>内容に同意して署名</AppButton>
    <AppButton variant="text" disabled={state === 'saving'} onClick={() => change('ready')}>戻る</AppButton>
  </Stack>;
}
