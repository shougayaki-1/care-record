import { EmptyState, PageSection } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import type { Statements } from './schema';
import { dateRange, difference, timeLabel, yen } from './presentation';
import { StatementBreakdown } from './StatementBreakdown';

export function PublishedStatements({ statements }: { statements: Statements }) {
  if (!statements.length) {
    return <EmptyState title="公開された給与明細はありません" description="対象の締め月を確認するか、給与担当者にお問い合わせください。" />;
  }
  return <Stack spacing={2} sx={{ fontVariantNumeric: 'tabular-nums' }}>
    {statements.map((entry, index) => <PageSection component="section" key={entry.id} data-testid={'published-salary-' + entry.revision}>
      <Stack spacing={1.5} sx={{ overflowWrap: 'anywhere' }}>
        <Stack spacing={1} alignItems="flex-start">
          <Typography variant="body2">{entry.office}　{timeLabel(entry.at)} 公開</Typography>
          <Typography variant="body2">{entry.previous ? '以前の公開版' : '公開済み'}</Typography>
          <Typography variant="h6" component="h2">{dateRange(entry.detail.start, entry.detail.end)}　第{entry.revision}版</Typography>
          <Typography variant="h5" component="p">控除前総額　{yen(entry.detail.gross)}</Typography>
          {entry.difference !== null && <Typography>前の公開版との差額　{difference(entry.difference)}</Typography>}
        </Stack>
        <details open={index === 0}>
          <summary>勤務時間と給与の内訳</summary>
          <StatementBreakdown detail={entry.detail} summarized />
        </details>
      </Stack>
    </PageSection>)}
  </Stack>;
}
