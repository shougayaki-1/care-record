import { Box, Chip } from '@/components/ui/mui';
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

export function PremiumHoursChip({ name, premium, reference, alertColor }: {
  name: string;
  premium: Premium;
  reference: boolean;
  alertColor: 'warning' | 'error';
}) {
  return (
    <Chip size="small" variant="outlined" color={Math.abs(premium.diff / 60) >= 0.1 ? alertColor : 'default'}
      sx={{
        height: 'auto', minHeight: 24, maxWidth: '100%',
        '& .MuiChip-label': { whiteSpace: 'normal', overflowWrap: 'anywhere', py: 0.5 },
      }}
      label={<>
        <Box component="span" sx={{ display: 'block', fontWeight: 'bold' }}>{name}{reference && '（従来集計）'}</Box>
        <PremiumHours premium={premium} />
      </>} />
  );
}
