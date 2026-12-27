'use client';

import { useState, type ReactNode } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import type { ReviewKind } from './reviewReturn';

type Props = Readonly<{
  month: string;
  workDate?: string;
  kind?: ReviewKind;
  today: string;
  action: string;
  children: ReactNode;
}>;

export function PendingReviewPeriod({ month, workDate = '', kind, today, action, children }: Props) {
  const [period, setPeriod] = useState({ month, workDate });
  const changed = period.month !== month || period.workDate !== workDate;
  return <>
    <Stack component="form" action={action} method="get" spacing={1.5}>
      <AppTextField name="month" type="month" label="対象月（日本時間）" required value={period.month}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: '1000-01', max: today.slice(0, 7) } }}
        onChange={event => {
          const next = event.target.value;
          setPeriod({ month: next, workDate: next && !period.workDate.startsWith(next + '-') ? '' : period.workDate });
        }} />
      <AppTextField name="workDate" type="date" label="勤務日で絞り込む（任意）" value={period.workDate}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: '1000-01-01', max: today } }}
        onChange={event => {
          const day = event.target.value;
          setPeriod({ month: day ? day.slice(0, 7) : period.month, workDate: day });
        }} />
      {kind && <input type="hidden" name="kind" value={kind} />}
      <AppButton type="submit">担当案件を確認</AppButton>
    </Stack>
    {changed ? <Typography role="status" variant="body2">
      {!period.month ? '対象月を入力してください。'
        : period.month > today.slice(0, 7) || period.workDate > today ? '本日までの対象月・勤務日を指定してください。'
        : (period.workDate || period.month + '（勤務日の絞り込みなし）') + ' の案件を表示するには「担当案件を確認」を押してください。'}
    </Typography> : children}
  </>;
}
