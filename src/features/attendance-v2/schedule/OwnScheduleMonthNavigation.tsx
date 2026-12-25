import { AppButton } from '@/components/ui/AppButton';
import { MonthField } from '@/components/ui/MonthField';
import { Box, Stack } from '@/components/ui/mui';

const target = '/app/attendance-v2/current-schedule';

function params(month: string) {
  return `${target}?${new URLSearchParams({ month }).toString()}`;
}

export function OwnScheduleMonthNavigation({ month, previousMonth, nextMonth }: Readonly<{
  month: string;
  previousMonth: string | null;
  nextMonth: string | null;
}>) {
  return (
    <Stack spacing={1.5} sx={{ mb: 2, minWidth: 0 }}>
      <Stack component="form" action={target} method="get" aria-label="対象月の選択"
        direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1.5}>
        <MonthField key={month} label="対象月" name="month" defaultValue={month} required size="small"
          slotProps={{ htmlInput: { min: '1000-01', max: '9999-11' } }}
          sx={{
            minWidth: 0, width: { xs: '100%', sm: 'auto' },
            // Keep the shared accessible picker button, not a duplicate native glyph.
            '& input[type="month"]::-webkit-calendar-picker-indicator': { display: 'none' },
          }} />
        <AppButton type="submit" variant="outlined" sx={{ minHeight: 44 }}>選んだ月を表示</AppButton>
      </Stack>
      <Box component="nav" aria-label="前後の月" sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', minWidth: 0 }}>
        {previousMonth && (
          <AppButton href={params(previousMonth)}
            variant="text" aria-label={`前月（${previousMonth}）`} sx={{ minHeight: 44 }}>前月</AppButton>
        )}
        {nextMonth && (
          <AppButton href={params(nextMonth)}
            variant="text" aria-label={`翌月（${nextMonth}）`} sx={{ minHeight: 44 }}>翌月</AppButton>
        )}
      </Box>
    </Stack>
  );
}
