import { Box, Stack, Typography } from '@/components/ui/mui';
import type { LaborPremiumType } from '@/utils/laborPremium';
import type { OvertimeReferenceMinutes } from '@/utils/overtimeReferenceDisplay';

const OVERTIME_REFERENCE_NOTICE =
  '日次と週次の参考値は重なることがあるため、足し合わせないでください。同じ日に複数の勤務があると、統計とCSVの時間外に同じ超過分が重複する場合があります。給与計算には使わないでください。';

function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours}時間${rest > 0 ? `${rest}分` : ''}` : `${rest}分`;
}

export function OvertimeReferenceValues({ values }: { values: OvertimeReferenceMinutes }) {
  return (
    <Stack spacing={0.25} sx={{ mt: 1, minWidth: 0, borderTop: 1, borderColor: 'divider', pt: 0.5 }}>
      <Typography variant="body2" color="text.secondary">参考値（合算不可）</Typography>
      <Typography variant="body2">
        日次のみ：予定{formatMinutes(values.daily.planned)} ／ 実績{formatMinutes(values.daily.actual)}
      </Typography>
      <Typography variant="body2">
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
    <Box component="section" aria-label="時間外の参考集計" sx={{ mt: 1.5, pt: 1.5, borderTop: 1, borderColor: 'divider', fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
      <Typography variant="subtitle2" fontWeight={500}>時間外の参考集計</Typography>
      <Typography variant="body2" color="text.secondary">{OVERTIME_REFERENCE_NOTICE}</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={{ xs: 1, sm: 2 }} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
        {premiumTypes.map(type => {
          const values = totals.get(type.id);
          return values ? (
            <Box key={type.id}>
              <Typography variant="body2" fontWeight={500}>{type.name}</Typography>
              {type.overtime_daily_threshold_hours != null && type.overtime_weekly_threshold_hours != null && (
                <Typography variant="body2" color="text.secondary">
                  設定値：1日{type.overtime_daily_threshold_hours}時間 ／ 1週{type.overtime_weekly_threshold_hours}時間
                </Typography>
              )}
              <OvertimeReferenceValues values={values} />
            </Box>
          ) : null;
        })}
      </Stack>
    </Box>
  );
}
