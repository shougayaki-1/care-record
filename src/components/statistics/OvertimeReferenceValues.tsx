import { Box, Stack, Typography } from '@/components/ui/mui';
import type { LaborPremiumType } from '@/utils/laborPremium';
import type { OvertimeReferenceMinutes } from '@/utils/overtimeReferenceDisplay';

const OVERTIME_REFERENCE_NOTICE =
  '日次と週次は片方の基準だけで集計した参考値です。時間が重なる場合があるため、足し合わせないでください。CSVは従来の集計です。';

function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours}時間${rest > 0 ? `${rest}分` : ''}` : `${rest}分`;
}

export function OvertimeReferenceValues({ values }: { values: OvertimeReferenceMinutes }) {
  return (
    <Stack spacing={0.25} sx={{ mt: 0.5 }}>
      <Typography variant="caption" color="text.secondary">
        日次のみ：予定{formatMinutes(values.daily.planned)} ／ 実績{formatMinutes(values.daily.actual)}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        週次のみ：予定{formatMinutes(values.weekly.planned)} ／ 実績{formatMinutes(values.weekly.actual)}
      </Typography>
    </Stack>
  );
}

export function OvertimeReferenceSummary({
  premiumTypes,
  totals,
}: {
  premiumTypes: LaborPremiumType[];
  totals: ReadonlyMap<string, OvertimeReferenceMinutes>;
}) {
  return (
    <Box component="section" aria-label="時間外の参考集計" sx={{ mt: 1.5, pt: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
      <Typography variant="subtitle2" fontWeight="bold">時間外の参考集計</Typography>
      <Typography variant="caption" color="text.secondary">{OVERTIME_REFERENCE_NOTICE}</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 2 }} sx={{ mt: 1 }}>
        {premiumTypes.map(type => {
          const values = totals.get(type.id);
          return values ? (
            <Box key={type.id}>
              <Typography variant="body2" fontWeight="bold">{type.name}</Typography>
              <OvertimeReferenceValues values={values} />
            </Box>
          ) : null;
        })}
      </Stack>
    </Box>
  );
}
