import { AppButton } from '@/components/ui/AppButton';
import { Stack } from '@/components/ui/mui';
import { resolveSelfAttendanceSourceDay, type SelfAttendanceMonth } from './selfAttendanceMonth';

type Props = Readonly<{
  page: 'dashboard' | 'actuals' | 'leave';
  month: SelfAttendanceMonth;
  leaveFragment?: `#leave-${string}` | '';
  selectedDate?: string | null;
}>;

/** A plain GET submits a fresh document request through the existing server
 * reader. Never prefetch, write or retry a business operation. */
export function SelfAttendanceFreshReadForm({ page, month, selectedDate, leaveFragment }: Props) {
  const date = resolveSelfAttendanceSourceDay(selectedDate, month.period);
  const actuals = page === 'actuals';
  const hash = page === 'leave' ? leaveFragment ?? '' : '';
  return (
    <Stack component="form" method="get" action={actuals ? '/app/attendance-v2/me/actuals' : '/app/attendance-v2/me' + hash}>
      <input type="hidden" name="month" value={month.month} />
      {page === 'leave' ? <input type="hidden" name="view" value="leave" />
        : date && <input type="hidden" name={actuals ? 'date' : 'sourceDate'} value={date} />}
      <AppButton type="submit" variant="outlined" sx={{ minHeight: 44 }}>この月を再読み込み</AppButton>
    </Stack>
  );
}
