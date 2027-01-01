import { Box, Stack, Typography } from '@/components/ui/mui';
import type { PremiumComparison } from '@/utils/statisticsAggregation';

type Premium = PremiumComparison[string];

export function PremiumHours({ premium }: { premium: Premium }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexWrap: 'wrap', columnGap: 1, justifyContent: 'inherit' }}>
      <span>予定 {(premium.planned / 60).toFixed(1)}h</span>
      <span>実績 {(premium.actual / 60).toFixed(1)}h</span>
      <span>差異 {premium.diff >= 0 ? '+' : ''}{(premium.diff / 60).toFixed(1)}h</span>
    </Box>
  );
}

export function PremiumHoursSummary({ name, premium, reference }: {
  name: string;
  premium: Premium;
  reference: boolean;
}) {
  return (
    <Stack sx={{ minWidth: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>
      <Typography variant="body2" color="text.secondary">{name}{reference && '（従来集計）'}</Typography>
      <PremiumHours premium={premium} />
    </Stack>
  );
}
