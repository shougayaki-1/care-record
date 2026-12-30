'use client';

import { useState } from 'react';
import { AppTextField } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';

type Released = Readonly<{ halfDays: number; asOf: string; expires: string; kind: 'custom' | 'statutory' }>;

// Local preview of an already released balance. No application or ledger write.
export function LeavePlan({ halfDays, asOf, expires, kind }: Released) {
  const [count, setCount] = useState('');
  const valid = /^[1-9][0-9]*$/.test(count) && Number.isSafeInteger(Number(count)) && Number(count) <= Math.floor(halfDays / 2);
  return <Stack spacing={1}>
    <Typography component="h3" variant="subtitle1">{kind === 'custom' ? '独自休暇' : '年次有給休暇'}の取得計画</Typography>
    <Typography>{asOf}時点の比較残数を使った試算です。{expires}以降の取得や現在の申請可否は判定しません。</Typography>
    {halfDays >= 2 ? <>
      <AppTextField label="追加で取得したい日数（全日）" value={count}
        onChange={event => setCount(event.target.value)} error={count !== '' && !valid}
        helperText={'1〜' + Math.floor(halfDays / 2) + 'の整数を入力してください。'}
        slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 10 } }} />
      <Typography role="status">{valid ? '取得後の見込み残数 ' + (halfDays / 2 - Number(count)) + '日' : '日数を入力すると見込み残数を表示します。'}</Typography>
    </> : <Typography>全日で計画できる残数はありません。</Typography>}
    <Typography>ここで入力しても申請は送信されず、残数は変わりません。</Typography>
  </Stack>;
}
