'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { Stack, Typography } from '@/components/ui/mui';

type Filter = 'all' | 'returned' | 'leave';
const ApplicationFilter = createContext<readonly [Filter, (value: Filter) => void] | null>(null);

export function ApplicationFilterProvider({ children }: { children: ReactNode }) {
  const state = useState<Filter>('all');
  return <ApplicationFilter.Provider value={state}>{children}</ApplicationFilter.Provider>;
}

type Row = Readonly<{
  item: ReactNode;
  // Absent unless returned. A returned application can have no deadline.
  followUp?: { leave: boolean; dueAt: string | null };
}>;

export function SelfApplicationList({ rows }: { rows: readonly Row[] }) {
  const local = useState<Filter>('all');
  const [filter, setFilter] = useContext(ApplicationFilter) ?? local;
  const returned = rows.filter(row => row.followUp);
  const leave = returned.filter(row => row.followUp?.leave);
  const showReturned = returned.length > leave.length;
  const selected = filter === 'returned' && returned.length ? (showReturned ? returned : leave)
    : filter === 'leave' && leave.length ? leave : null;
  const visible = selected ? selected.sort((a, b) => {
    const first = a.followUp?.dueAt;
    const second = b.followUp?.dueAt;
    if (!first) return second ? 1 : 0;
    if (!second) return -1;
    return Date.parse(first) - Date.parse(second);
  }) : rows;

  return <>
    {returned.length > 0 && <Stack spacing={1} sx={{ mt: 1 }}>
      <Stack role="group" aria-label="申請の表示範囲" direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap">
        <AppButton type="button" aria-pressed={!selected} variant={selected ? 'outlined' : 'contained'}
          onClick={() => setFilter('all')} sx={{ minHeight: 44 }}>すべての申請</AppButton>
        {showReturned && <AppButton type="button" aria-pressed={selected === returned} variant={selected === returned ? 'contained' : 'outlined'}
          onClick={() => setFilter('returned')} sx={{ minHeight: 44 }}>すべての差戻し（{returned.length}件）</AppButton>}
        {leave.length > 0 && <AppButton type="button" aria-pressed={selected === leave} variant={selected === leave ? 'contained' : 'outlined'}
          onClick={() => setFilter('leave')} sx={{ minHeight: 44 }}>差戻しの休暇（{leave.length}件）</AppButton>}
      </Stack>
      {selected && <Typography role="status" variant="body2">
        {selected === leave ? '休暇の差戻し' : 'すべての差戻し'}を対応期限の早い順に表示しています。申請日時で対象を照合し、対応方法を担当者に確認してください。
        {selected.some(row => row.followUp?.dueAt === null) && '期限が未設定の申請は末尾にあります。担当者に期限も確認してください。'}
      </Typography>}
    </Stack>}
    <Stack component="ul" spacing={2} sx={{ my: 1, pl: 3 }}>
      {visible.map(row => row.item)}
    </Stack>
  </>;
}

export function ApplicationJump({ target, count }: { target: string; count: number }) {
  const [, setFilter] = useContext(ApplicationFilter) ?? [];
  return (
    <AppButton type="button" variant="outlined" aria-controls={target} sx={{ minHeight: 44 }}
      onClick={() => {
        const heading = document.getElementById(target);
        if (!heading) return;
        setFilter?.('returned');
        heading.focus();
      }}>
      差戻し{count}件の申請状況を確認
    </AppButton>
  );
}
