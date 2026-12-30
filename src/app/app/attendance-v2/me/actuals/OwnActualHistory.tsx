import { AppButton } from '@/components/ui/AppButton';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { formatVerifiedSeconds, type SelfVerifiedDay } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { actualVersionComparison, ownDayLinks } from '../ownMonthPresentation';

type HistoryRow = Readonly<{
  day: SelfVerifiedDay;
  comparison: NonNullable<ReturnType<typeof actualVersionComparison>>;
}>;

function difference(change: number | null) {
  if (change === null) return '未確認';
  return change === 0 ? '増減なし'
    : formatVerifiedSeconds(Math.abs(change)) + (change > 0 ? '増' : '減');
}

function presentCurrent(row: HistoryRow) {
  const { day } = row;
  switch (day.state) {
    case 'verified-work':
      return { label: '承認済み実働', value: formatVerifiedSeconds(day.seconds) };
    case 'pending':
      return { label: '承認待ちの提出値', value: formatVerifiedSeconds(day.seconds) };
    case 'remanded':
      return { label: '差戻し', value: '現在の実働は未確認' };
    default:
      return { label: '根拠の再確認', value: '現在の実働は未確認' };
  }
}

export function OwnActualHistory({ days, selectedDate }: Readonly<{
  days: readonly SelfVerifiedDay[];
  selectedDate: string | null;
}>) {
  const rows = days.flatMap(day => {
    const comparison = actualVersionComparison(day);
    return comparison ? [{ day, comparison }] : [];
  });
  if (rows.length === 0) return null;
  const approved = rows.filter(({ comparison }) => comparison.kind === 'approved').length;
  const proposed = rows.filter(({ comparison }) => comparison.kind === 'proposed').length;
  const unknown = rows.length - approved - proposed;

  return <Box component="details" open={rows.some(({ day }) => day.date === selectedDate) || undefined}>
    <Box component="summary" id="previous-actual-days"
      sx={{ cursor: 'pointer', minHeight: 44, py: 1.25, scrollMarginTop: 12 }}>
      過去の承認値を確認できる日（{rows.length}日）
    </Box>
    <Stack spacing={1}>
      <Typography variant="body2">
        承認済みの比較 {approved}日・承認待ち {proposed}日・現行未確認 {unknown}日
      </Typography>
      <Typography variant="body2" color="text.secondary">
        照合できた過去の承認値との比較です。全版の履歴、変更理由、承認の日時・操作者・根拠は取得していません。
        過去の承認値や未承認値は、現在の確認済み実働の合計には足しません。
      </Typography>
      <Box component="nav" aria-label="過去の承認値がある日の内訳">
        <Stack component="ul" spacing={0} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {rows.map(row => {
            const { day, comparison } = row;
            const current = presentCurrent(row);
            const values = [
              ['過去の承認値', formatVerifiedSeconds(comparison.previous)],
              [current.label, current.value],
              [comparison.kind === 'approved' ? '承認済みの増減' : comparison.kind === 'proposed' ? '提出値の増減（未承認）' : '実働の増減',
                difference(comparison.change)],
            ];
            return <Box component="li" key={day.date} sx={{ borderTop: 1, borderColor: 'divider', py: 1 }}>
              <AppButton intent="secondary" variant="text" href={ownDayLinks(day.date).actual}
                aria-current={day.date === selectedDate ? 'true' : undefined}
                aria-label={day.date + 'の過去の承認値を確認'} sx={{ minHeight: 44 }}>
                {Number(day.date.slice(8))}日　内訳を見る
              </AppButton>
              <Box component="dl" sx={{
                display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' },
                gap: { xs: 0.75, sm: 1.5 }, m: 0,
              }}>
                {values.map(([label, value]) => <Box key={label} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography component="dt" color="text.secondary" variant="body2">{label}</Typography>
                  <Typography component="dd" variant="body2" sx={{ m: 0 }}>{value}</Typography>
                </Box>)}
              </Box>
            </Box>;
          })}
        </Stack>
      </Box>
    </Stack>
  </Box>;
}
