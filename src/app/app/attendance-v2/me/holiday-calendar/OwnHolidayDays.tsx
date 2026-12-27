'use client';

import { useState } from 'react';
import { AppButton } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';

type HolidayDay = Readonly<{
  day: string;
  classification: string;
  statutory: boolean;
  adjustment: string | null;
  confirmation: string | null;
}>;

const filters = { all: '全日', statutory: '法定休日', adjusted: '振替・代休', missing: '未確定' } as const;
export type HolidayFilter = keyof typeof filters;

export function OwnHolidayDays({ days, initialFilter }: { days: readonly HolidayDay[]; initialFilter: HolidayFilter }) {
  const [filter, setFilter] = useState(initialFilter);
  const groups = {
    all: days,
    statutory: days.filter(day => day.statutory),
    adjusted: days.filter(day => day.adjustment !== null),
    missing: days.filter(day => day.confirmation === null),
  };
  const visible = groups[filter];
  return (
    <Stack spacing={2}>
      {filter !== 'all' && <input type="hidden" form="own-holiday-month" name="filter" value={filter} />}
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label="休日暦の絞り込み">
        {(Object.keys(filters) as HolidayFilter[]).map(key => (
          <AppButton key={key} type="button" intent="secondary" variant={key === filter ? 'outlined' : 'text'}
            aria-pressed={key === filter} onClick={() => setFilter(key)} sx={{ minHeight: 44, fontWeight: key === filter ? 'bold' : 'normal' }}>
            {filters[key]}（{groups[key].length}日）
          </AppButton>
        ))}
      </Stack>
      <Typography role="status" variant="body2" color="text.secondary">
        {visible.length ? `${filters[filter]}の${visible.length}日を表示中` : '表示中の休日暦に該当する日はありません。'}
      </Typography>
      {visible.map(day => (
        <Stack key={day.day} spacing={0.5}>
          <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap">
            <Typography component="h3" variant="subtitle2"><time dateTime={day.day}>{day.day}</time></Typography>
            {(day.adjustment || day.statutory) && (
              <AppButton variant="text" intent="secondary" sx={{ minHeight: 44 }}
                href={`/app/attendance-v2/me/actuals?month=${day.day.slice(0, 7)}&date=${day.day}`}
                aria-label={`${day.day}の実働を確認`}>実働を確認</AppButton>
            )}
          </Stack>
          <Typography variant="body2">{day.classification}</Typography>
          {day.adjustment && <Typography variant="body2">{day.adjustment}</Typography>}
          {day.confirmation && <Typography variant="caption" color="text.secondary">{day.confirmation}</Typography>}
        </Stack>
      ))}
    </Stack>
  );
}
