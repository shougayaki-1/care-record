'use client';

import { useState, type ReactNode } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';

type Operation = 'reopen' | 'recover' | 'reclose';
const labels = { all: 'すべて', reopen: '締め解除', recover: '変更の再確認', reclose: '締め直し' };

export function RevisionQueue({ selected, latest, items, children }: Readonly<{
  selected: string;
  latest: string;
  items: readonly { operation: Operation; card: ReactNode }[];
  children: ReactNode;
}>) {
  const [month, setMonth] = useState(selected);
  const [filter, setFilter] = useState<Operation | 'all'>('all');
  const counts = { all: items.length, reopen: 0, recover: 0, reclose: 0 };
  for (const item of items) counts[item.operation]++;
  const filters = (['all', 'reopen', 'recover', 'reclose'] as const).filter(key => counts[key] > 0);
  return <>
    <Stack component="form" action="/app/attendance-v2/admin/closing/revisions" method="get"
      direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <AppTextField name="month" type="month" required label="対象月（日本時間）" value={month}
        onChange={event => setMonth(event.target.value)}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: '1000-01', max: latest } }} />
      <AppButton type="submit">対象月の担当を確認</AppButton>
    </Stack>
    {month !== selected && <Typography role="status" variant="body2">
      {!month || month > latest || month < '1000-01' ? '前月までの対象月を指定してください。'
        : month + ' の案件を表示するには「対象月の担当を確認」を押してください。'}
    </Typography>}
    {/* Keep one-shot actions and receipts mounted until a new authorized read. */}
    <div hidden={month !== selected}>
      <Stack spacing={2}>
        {items.length > 0 && <>
          <Typography component="h2" variant="subtitle1">{selected} の担当案件（このページの読込時点）</Typography>
          {filters.length > 2 && <Stack role="group" aria-label="このページの操作種別"
            direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            {filters.map(key =>
              <AppButton key={key} type="button" variant={filter === key ? 'contained' : 'outlined'}
                aria-pressed={filter === key} onClick={() => setFilter(key)} sx={{ minHeight: 44 }}>
                {labels[key]}（{counts[key]}件）
              </AppButton>)}
          </Stack>}
          <Stack component="ul" spacing={1.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {items.map(({ operation, card }, index) =>
              <li key={index} hidden={filter !== 'all' && filter !== operation}>{card}</li>)}
          </Stack>
        </>}
        {children}
      </Stack>
    </div>
  </>;
}
