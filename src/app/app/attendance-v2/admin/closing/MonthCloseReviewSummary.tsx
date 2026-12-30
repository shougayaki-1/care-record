import { Stack, Typography, Box } from '@/components/ui/mui';
import { summarizeCloseDays, summarizeCloseTickets } from './monthReviewSummary';
import type { CloseCaseView } from './closeCaseWeb';
import type { MonthBatchView } from './inbox/month/monthCloseBatch';

function CountList({ title, counts, heading = 'h2' }: { title: string; heading?: 'h2' | 'h3'; counts: readonly (readonly [string, number, string])[] }) {
  return <Stack component="section" aria-label={title} spacing={0.75}>
    <Typography component={heading} variant="subtitle2">{title}</Typography>
    <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1, m: 0 }}>
      {counts.map(([label, count, unit]) => <Box key={label} sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', borderBottom: 1, pb: 0.5, borderColor: 'divider' }}>
        <Typography component="dt" variant="body2">{label}</Typography>
        <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>{count}{unit}</Typography>
      </Box>)}
    </Box>
  </Stack>;
}

export function MonthCloseDaySummary({ days }: { days: Extract<CloseCaseView, { days: unknown }>['days'] }) {
  const counts = summarizeCloseDays(days);
  return <CountList title="日別確認の内訳" counts={[
    ['確認済み勤務の日数', counts.work, '日'], ['確認済み非勤務の日数', counts.nonwork, '日'], ['未確認の日数', counts.unconfirmed, '日'],
  ]} />;
}

export function MonthCloseTicketSummary({ rows }: { rows: MonthBatchView['rows'] }) {
  const counts = summarizeCloseTickets(rows);
  return <Stack spacing={0.75}>
    <CountList title="この事前検査の内訳" heading="h3" counts={[
      ['確定対象', counts.ready, '件'], ['未確認日あり', counts.incomplete, '件'],
      ['同名・重複票の保留', counts.ambiguous, '件'], ['根拠照合の保留', counts.held, '件'], ['本人確認方法の保留', counts['no-password'], '件'],
    ]} />
    <Typography variant="body2" color="text.secondary">表示された確認票だけの内訳です。未発行の票や事業所全体の状況は含みません。</Typography>
  </Stack>;
}
