'use client';

import { useState } from 'react';
import { AppButton } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';

type HolidayDay = Readonly<{
  day: string;
  classification: string;
  adjustment: string | null;
  confirmation: string | null;
}>;

const filters = { all: '全日', adjusted: '振替・代休', missing: '未確定' } as const;
type Filter = keyof typeof filters;

export function OwnHolidayDays({ days }: { days: readonly HolidayDay[] }) {
  const [filter, setFilter] = useState<Filter>('all');
  const groups = {
    all: days,
    adjusted: days.filter(day => day.adjustment !== null),
    missing: days.filter(day => day.confirmation === null),
  };
  const visible = groups[filter];
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label="休日暦の絞り込み">
        {(Object.keys(filters) as Filter[]).map(key => (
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
          <Typography component="h3" variant="subtitle2"><time dateTime={day.day}>{day.day}</time></Typography>
          <Typography variant="body2">{day.classification}</Typography>
          {day.adjustment && <Typography variant="body2">{day.adjustment}</Typography>}
          {day.confirmation && <Typography variant="caption" color="text.secondary">{day.confirmation}</Typography>}
        </Stack>
      ))}
    </Stack>
  );
}
