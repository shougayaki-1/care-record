import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { AggregateFreshnessPresentation } from './aggregateFreshnessPresentation';

/** Caption only; it does not fetch or mutate a result, store old measurements, or render any action. */
export function AggregateFreshnessNotice({ view }: { view: AggregateFreshnessPresentation }) {
  return <Stack spacing={1} component="section" aria-label={view.domain === 'source' ? '表示元の状態' : '算定候補の状態'}>
    <Alert severity={view.severity}>{view.message}</Alert>
    {view.detail.length === 1 && <Typography variant="body2">{view.detail[0]}</Typography>}
    {view.detail.length > 1 && <Box component="ul" sx={{ m: 0, pl: 3, overflowWrap: 'anywhere' }}>
      {view.detail.map(detail => <Typography key={detail} component="li" variant="body2">{detail}</Typography>)}
    </Box>}
    <Typography variant="body2" color="text.secondary">{view.limitation}</Typography>
  </Stack>;
}
