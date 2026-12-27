'use client';

import { useState, type ReactNode } from 'react';
import { AppButton, AppTextField, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import type { SelfAttendanceMonth } from '../me/selfAttendanceMonth';

export function VisitComparisonDate({ month, selectedDate, action, today, children }: {
  month: SelfAttendanceMonth; selectedDate?: string; action: string; today: string; children: ReactNode;
}) {
  const [date, setDate] = useState(selectedDate ?? '');
  const changing = selectedDate && date !== selectedDate;
  function adjacent(offset: number) {
    if (!selectedDate) return null;
    const day = Number(selectedDate.slice(-2)) + offset;
    const target = month.month + '-' + String(day).padStart(2, '0');
    if (target < month.period.startDate || target > month.period.endDate || target > today) return null;
    return <AppButton variant="text" href={action + '?month=' + month.month + '&date=' + target} sx={{ minHeight: 44 }}>
      {offset < 0 ? '前日' : '翌日'}の記録を照合
    </AppButton>;
  }

  return <>
    <SectionCard component="section" aria-labelledby="own-visit-reference-date">
      <Stack spacing={1.5}>
        <Typography component="h2" variant="h6" id="own-visit-reference-date">{month.label}の勤務日</Typography>
        <Stack component="form" action={action} method="get"
          direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1}>
          <input type="hidden" name="month" value={month.month} />
          <AppTextField type="date" label="勤務日（日本時間）" name="date" size="small" required
            value={date} onChange={event => setDate(event.target.value)}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: {
              min: month.period.startDate, max: month.period.endDate,
            } }} />
          <AppButton type="submit">この日の記録を照合</AppButton>
        </Stack>
        {changing && selectedDate ? <>
          <Typography role="status">勤務日を変更しました。「この日の記録を照合」で表示を更新してください。</Typography>
          <AppButton variant="text" onClick={() => setDate(selectedDate)}>{selectedDate} の表示に戻す</AppButton>
        </> : selectedDate && <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
          {adjacent(-1)}{adjacent(1)}
        </Stack>}
      </Stack>
    </SectionCard>
    {!changing && children}
  </>;
}
