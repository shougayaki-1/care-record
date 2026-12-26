'use client';

import { useState, type ReactNode } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { Stack, Typography } from '@/components/ui/mui';

type Row = Readonly<{
  item: ReactNode;
  // Absent for other requests. A returned leave request can have no deadline.
  leaveDueAt?: string | null;
}>;

export function SelfApplicationList({ rows }: { rows: readonly Row[] }) {
  const [review, setReview] = useState(false);
  const returned = rows.filter(row => row.leaveDueAt !== undefined);
  const reviewing = review && returned.length > 0;
  const visible = reviewing ? returned.sort((a, b) => {
    if (!a.leaveDueAt) return b.leaveDueAt ? 1 : 0;
    if (!b.leaveDueAt) return -1;
    return Date.parse(a.leaveDueAt) - Date.parse(b.leaveDueAt);
  }) : rows;

  return <>
    {returned.length > 0 && <Stack spacing={1} sx={{ mt: 1 }}>
      <Stack role="group" aria-label="申請の表示範囲" direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton type="button" aria-pressed={!reviewing} variant={reviewing ? 'outlined' : 'contained'}
          onClick={() => setReview(false)} sx={{ minHeight: 44 }}>すべての申請</AppButton>
        <AppButton type="button" aria-pressed={reviewing} variant={reviewing ? 'contained' : 'outlined'}
          onClick={() => setReview(true)} sx={{ minHeight: 44 }}>差戻しの休暇（{returned.length}件）</AppButton>
      </Stack>
      {reviewing && <Typography role="status" variant="body2">
        休暇の差戻しを対応期限の早い順に表示しています。申請日時で対象を照合し、対応方法を担当者に確認してください。
        {returned.some(row => row.leaveDueAt === null) && '期限が未設定の申請は末尾にあります。担当者に期限も確認してください。'}
      </Typography>}
    </Stack>}
    <Stack component="ul" spacing={2} sx={{ my: 1, pl: 3 }}>
      {visible.map(row => row.item)}
    </Stack>
  </>;
}
