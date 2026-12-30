'use client';

import { useState } from 'react';
import { AppButton } from '@/components/ui';
import { Box, Stack, Typography } from '@/components/ui/mui';

import {
  extraFilters, holidayClassLabels, holidayFilterLabels, matchesHolidayFilter, primaryFilters,
  type HolidayDisplayDay, type HolidayFilter,
} from './holidayDayFilters';

export function OwnHolidayDays({ days, initialFilter }: { days: readonly HolidayDisplayDay[]; initialFilter: HolidayFilter }) {
  const [filter, setFilter] = useState(initialFilter);
  const visible = days.filter(day => matchesHolidayFilter(day, filter));
  const buttons = (choices: readonly HolidayFilter[]) => choices.map(key => {
    const count = days.filter(day => matchesHolidayFilter(day, key)).length;
    return <AppButton key={key} type="button" intent="secondary" variant={key === filter ? 'outlined' : 'text'}
      aria-pressed={key === filter} onClick={() => setFilter(key)} sx={{ minHeight: 44, fontWeight: key === filter ? 'bold' : 'normal' }}>
      {holidayFilterLabels[key]}（{count}日）
    </AppButton>;
  });
  return (
    <Stack spacing={2}>
      {filter !== 'all' && <input type="hidden" form="own-holiday-month" name="filter" value={filter} />}
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label="休日暦の絞り込み">
        {buttons(primaryFilters)}
      </Stack>
      <Box component="details" open={extraFilters.some(key => key === filter) || undefined}>
        <Box component="summary" sx={{ cursor: 'pointer', minHeight: 44, py: 1 }}>ほかの休日区分で絞り込む</Box>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label="その他の休日区分">
          {buttons(extraFilters)}
        </Stack>
      </Box>
      <Typography role="status" variant="body2" color="text.secondary">
        {visible.length ? `${holidayFilterLabels[filter]}の${visible.length}日を表示中` : '表示中の休日暦に該当する日はありません。'}
      </Typography>
      {visible.map(day => (
        <Stack key={day.day} spacing={0.5}>
          <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap">
            <Typography component="h3" variant="subtitle2"><time dateTime={day.day}>{day.day}</time></Typography>
            {(day.adjustment || day.classes?.includes('statutory')) && (
              <AppButton variant="text" intent="secondary" sx={{ minHeight: 44 }}
                href={`/app/attendance-v2/me/actuals?month=${day.day.slice(0, 7)}&date=${day.day}`}
                aria-label={`${day.day}の実働を確認`}>実働を確認</AppButton>
            )}
          </Stack>
          <Typography variant="body2">{day.classes === null ? '未確定' : day.classes.map(key => holidayClassLabels[key]).join(' / ') || 'すべて非該当'}</Typography>
          {day.adjustment && <Typography variant="body2">{day.adjustment}</Typography>}
          {day.confirmation && <Typography variant="caption" color="text.secondary">{day.confirmation}</Typography>}
        </Stack>
      ))}
    </Stack>
  );
}
