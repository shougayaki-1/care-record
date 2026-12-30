'use client';

import { useActionState, useState } from 'react';
import { AppButton, DateTimeField } from '@/components/ui';
import { Alert, Checkbox, FormControlLabel, Stack } from '@/components/ui/mui';
import { formatVisitDutyClock } from '@/features/attendance-v2/visit-duty/visitDutyContract';
import type { EstimateOutcome } from './dutyEstimate';

export function EstimateForm({ save, startSecond, endSecond, reload }: Readonly<{
  save: (previous: EstimateOutcome, form: FormData) => Promise<EstimateOutcome>;
  startSecond: number | null; endSecond: number | null; reload: string;
}>) {
  const [start, setStart] = useState(startSecond === null ? '' : formatVisitDutyClock(startSecond));
  const [end, setEnd] = useState(endSecond === null ? '' : formatVisitDutyClock(endSecond));
  const [checked, setChecked] = useState(false);
  const [state, submit, pending] = useActionState<EstimateOutcome, FormData>(async (previous, form) => {
    if (previous !== 'idle' && previous !== 'invalid') return previous;
    try { return await save(previous, form); } catch { return 'unknown'; }
  }, 'idle');
  if (state === 'saved' || state === 'changed' || state === 'unknown') return <Stack spacing={1}>
    <Alert severity={state === 'saved' ? 'success' : 'warning'} role="status">
      {state === 'saved' ? '推定区間を更新しました。実績や承認状態は変更していません。' :
        state === 'changed' ? '申告や権限が変わりました。最新の状態を確認してください。' :
          '結果を確認できません。同じ操作を繰り返さず、最新の状態を確認してください。'}
    </Alert>
    <AppButton href={reload} variant="outlined">最新の見込みを確認</AppButton>
  </Stack>;
  return <form action={submit}>
    <Stack spacing={2}>
      <DateTimeField kind="time" label="推定開始（日本時間）" name="start" required value={start}
        onChange={e => setStart(e.target.value)} slotProps={{ htmlInput: { step: 1 } }} />
      <DateTimeField kind="time" label="推定終了（日本時間）" name="end" required value={end}
        onChange={e => setEnd(e.target.value)} slotProps={{ htmlInput: { step: 1 } }} />
      <FormControlLabel label="未確認の勤務はこの1区間だけです"
        control={<Checkbox name="onlyGap" value="yes" checked={checked} onChange={e => setChecked(e.target.checked)} />} />
      {state === 'invalid' && <Alert severity="warning">開始と終了の順序、確認済みの区間との重複、確認欄を見直してください。</Alert>}
      <AppButton type="submit" name="intent" value="record" disabled={pending || !checked}>推定区間を保存</AppButton>
      {startSecond !== null && <AppButton type="submit" variant="outlined" name="intent"
        value="withdraw" formNoValidate disabled={pending}>推定区間を取り下げる</AppButton>}
    </Stack>
  </form>;
}
