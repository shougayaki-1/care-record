'use client';

import { useEffect, useRef } from 'react';
import { AppButton } from '@/components/ui';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { RecordFeedCard } from '@/components/record/RecordFeedCard';
import type { RecordFeedItem } from '@/utils/recordFeed';

const jstDate = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function jstDateKey(date: Date): string {
  const parts = jstDate.formatToParts(date);
  const part = (type: 'year' | 'month' | 'day') => parts.find(value => value.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

type Props = {
  day: string;
  events: RecordFeedItem[];
  onDay: (day: string) => void;
  onSelect: (record: RecordFeedItem) => void;
  restoreKey?: string;
  onRestored?: () => void;
};

export function HistoryCalendar({ day, events, onDay, onSelect, restoreKey, onRestored }: Props) {
  const [year, month] = day.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const today = jstDateKey(new Date());
  const grouped = new Map<string, RecordFeedItem[]>();
  for (const event of events) {
    const instant = new Date(event.startAt);
    if (!Number.isFinite(instant.getTime())) continue;
    const date = jstDateKey(instant);
    const rows = grouped.get(date) ?? [];
    rows.push(event);
    grouped.set(date, rows);
  }
  const selected = grouped.get(day) ?? [];
  const details = useRef<HTMLDivElement>(null);
  const jumpToDay = useRef(false);
  const restored = useRef(false);
  useEffect(() => {
    if (restoreKey && !restored.current) {
      restored.current = true;
      const row = Array.from(details.current?.querySelectorAll<HTMLElement>('[data-record-key]') ?? [])
        .find(element => element.dataset.recordKey === restoreKey);
      (row?.querySelector('button') ?? details.current)?.focus();
      onRestored?.();
    } else if (jumpToDay.current) {
      jumpToDay.current = false;
      details.current?.focus();
    }
  }, [day, restoreKey, onRestored]);

  return <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1fr) minmax(0,1fr)' }, gap: 2, alignItems: 'start' }}>
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7,minmax(0,1fr))', gap: '2px', textAlign: 'center' }}>
      {Array.from('日月火水木金土', name => <Typography variant="caption" key={name}>{name}</Typography>)}
      {Array.from({ length: count }, (_, i) => {
        const date = day.slice(0, 8) + String(i + 1).padStart(2, '0');
        const total = grouped.get(date)?.length ?? 0;
        return <AppButton key={date} variant={date === day ? 'contained' : 'outlined'}
          aria-current={date === today ? 'date' : undefined} aria-pressed={date === day}
          aria-label={`${date} ${total}件`}
          onClick={() => {
            if (day === date) details.current?.focus();
            else {
              jumpToDay.current = true;
              onDay(date);
            }
          }}
          sx={{ gridColumnStart: i === 0 ? first + 1 : undefined, minWidth: 0, minHeight: 44, px: 0, py: 0.25,
            flexDirection: 'column', fontVariantNumeric: 'tabular-nums' }}>
          <time dateTime={date}>{i + 1}</time>
          <Typography variant="caption" sx={{ maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
            {total ? `${total}件` : '—'}
          </Typography>
        </AppButton>;
      })}
    </Box>
    <Stack ref={details} spacing={1} mt={{ xs: 1, lg: 0 }} role="region" aria-label={day + ' の記録'} tabIndex={-1}
      sx={{ '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
      <Typography component="h2" fontWeight="bold">{day} の記録（{selected.length}件）</Typography>
      {selected.map(item => <RecordFeedCard key={item.kind + ':' + item.id} item={item} onSelect={onSelect} />)}
      {!selected.length && <Typography>記録がありません</Typography>}
    </Stack>
  </Box>;
}
