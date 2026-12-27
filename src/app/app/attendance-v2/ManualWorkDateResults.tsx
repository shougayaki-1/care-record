'use client';

import { useState, type ReactNode } from 'react';
import { AppButton, AppTextField, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';

type Props = Readonly<{
  selectedDate: string;
  action: string;
  mode: 'correction' | 'review';
  max: string;
  children: ReactNode;
}>;

// Keep result links bound to the server-read date, including after a route change.
export function ManualWorkDateResults(props: Props) {
  return <DateSelection key={props.selectedDate} {...props} />;
}

function DateSelection({ selectedDate, action, mode, max, children }: Props) {
  const [date, setDate] = useState(selectedDate);
  const review = mode === 'review';
  const submit = review ? '対象日を表示' : '対象日の訂正を確認';
  const form = (
    <Stack component="form" action={action} method="get"
      direction={review ? { xs: 'column', sm: 'row' } : 'column'}
      spacing={review ? 1 : 1.5} alignItems={review ? { xs: 'stretch', sm: 'center' } : 'stretch'}>
      <AppTextField type="date" label="勤務日（日本時間）" name="workDate" required
        value={date} onChange={event => setDate(event.target.value)} size={review ? 'small' : undefined}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: '1000-01-01', max } }} />
      <AppButton type="submit">{submit}</AppButton>
    </Stack>
  );

  return <>
    {review ? form : <SectionCard>{form}</SectionCard>}
    {date === selectedDate ? children : (
      <Typography role="status" variant="body2">
        {date ? `${date} の内容を確認するには「${submit}」を押してください。` : '勤務日を入力してください。'}
      </Typography>
    )}
  </>;
}
