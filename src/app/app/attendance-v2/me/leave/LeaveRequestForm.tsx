'use client';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { AppButton, AppTextField } from '@/components/ui';
import { MenuItem, Stack, Typography } from '@/components/ui/mui';
import { asTime, unitLabels, type LeaveSummary } from './contract';
import { LeaveBalance } from './LeaveBalance';

function Send() {
  const { pending } = useFormStatus();
  return <AppButton type="submit" loading={pending}>休暇を申請</AppButton>;
}

export function LeaveRequestForm({ choices, submit, active }: {
  choices: LeaveSummary[];
  submit: (data: FormData) => Promise<void>;
  active: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState('');
  const current = choices[index];
  const available = [
    ...(current.fullDay && current.remaining >= current.dayMinutes ? ['day' as const] : []),
    ...(current.halfBoundary && current.remaining >= current.dayMinutes / 2 ? ['am' as const, 'pm' as const] : []),
    ...((current.hourly ?? 0) >= 60 && current.remaining >= 60 ? ['hour' as const] : []),
  ];
  const unit = selected || available[0] || '';
  return <form action={submit}><Stack spacing={2}>
    {choices.length > 1 ? <AppTextField name="choice" label="休暇の種類" select value={index}
      onChange={event => { setIndex(Number(event.target.value)); setSelected(''); }}>
      {choices.map((c, i) => <MenuItem key={i} value={i}>{c.label}（{c.kind === 'statutory' ? '法定' : '独自'}）</MenuItem>)}
    </AppTextField> : <input type="hidden" name="choice" value={0} />}
    <LeaveBalance value={current} />
    {!active && (available.length ? <>
      <AppTextField name="unit" label="取得単位" select value={unit} onChange={event => setSelected(event.target.value)}>
        {available.map(value => <MenuItem key={value} value={value}>{unitLabels[value]}</MenuItem>)}
      </AppTextField>
      {unit === 'hour' && <>
        <Typography variant="body2">勤務予定の範囲内で、1時間単位で指定してください。</Typography>
        <Stack direction="row" spacing={1}>
          <AppTextField type="time" name="from" label="開始" required slotProps={{ inputLabel: { shrink: true } }} />
          <AppTextField type="time" name="until" label="終了" required slotProps={{ inputLabel: { shrink: true } }} />
        </Stack>
      </>}
      {(unit === 'am' || unit === 'pm') && current.halfBoundary && <Typography>
        勤務予定のうち {asTime(current.halfBoundary)} {unit === 'am' ? 'まで' : 'から'} が対象です。
      </Typography>}
      <Send />
    </> : <Typography>この日に取得できる単位と残数を確認できません。</Typography>)}
  </Stack></form>;
}
