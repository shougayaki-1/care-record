import type { ComponentProps } from 'react';
import { PageSection } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { workDuration } from '@/features/attendance-v2/payroll-trial/payrollPresentation';
import { yenScale } from './money';
import { dateRange } from './presentation';
import type { StatementDetail } from '@/features/attendance-v2/ordinary-payroll-candidate/statement';

const suffix = { visit: '件', shift: '回', day: '日', month: 'か月', fixed: '件', metre: 'm' };
const number = new Intl.NumberFormat('ja-JP');
function exact(units: bigint) {
  if (!(units % yenScale)) return number.format(units / yenScale) + '円';
  let a = units, b = yenScale;
  while (b) [a, b] = [b, a % b];
  return number.format(units / a) + ' ÷ ' + number.format(yenScale / a) + '円';
}

export function StatementBreakdown({ detail, summarized = false, showPeriod = !summarized, compact = false, disclosure }: {
  detail: StatementDetail; summarized?: boolean;
  showPeriod?: boolean;
  compact?: boolean;
  disclosure?: (key: string) => Pick<ComponentProps<'details'>, 'open' | 'onToggle'>;
}) {
  const costs = detail.lines.filter(x => x.kind === 'expense').reduce((sum, line) => sum + BigInt(line.units), BigInt(0));
  const lines = detail.lines.map((line, index) => <details key={index}
      {...disclosure?.([index, line.kind, line.day, line.until, line.unit, line.label].join('/'))}>
      <summary>{line.kind === 'expense' ? '経費　' : ''}{line.label}　{exact(BigInt(line.units))}</summary>
      <Typography variant="body2">{line.day && (line.until ? dateRange(line.day, line.until) : line.day) + '　'}
        {line.supplied ? '確認済みの金額' : line.quantity !== null &&
          (line.unit === 'hour' ? workDuration(line.quantity) : number.format(line.quantity) + suffix[line.unit])}
        {line.rate !== null && ' × ' + line.rate + (line.unit === 'hour' ? '円／時間' : '円')}
        {line.kind === 'statutory-premium' && !line.supplied && line.rate === null && '　確認済みの割増率を適用'}
      </Typography>
    </details>);
  return <PageSection component="section"><Stack spacing={1} sx={{ overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>
    {!summarized && <Typography component="h3" variant="h6">控除前の総支給額　{number.format(detail.gross)}円</Typography>}
    <Typography variant="body2" color="text.secondary">{showPeriod && dateRange(detail.start, detail.end) + '　'}勤怠締め版 {detail.seal}</Typography>
    <Typography>実働 {workDuration(detail.worked)}（うち時間外 {workDuration(detail.daily + detail.weekly)}）</Typography>
    {detail.leave > 0 && <Typography>有給扱いの休暇 {workDuration(detail.leave)}。実働には含めません。</Typography>}
    {costs > BigInt(0) && <Typography>別途精算する経費　{exact(costs)}</Typography>}
    <Typography variant="body2">{detail.rounding === 'none' ? '金額の丸めなし' : '全項目を合計してから円未満を切り上げ'}。内訳は丸め前の金額です。</Typography>
    {compact && detail.lines.length > 8 ? <>
      {/* Display-only subtotals of the existing exact, unrounded lines. The
          authoritative gross and the full individual evidence stay intact. */}
      {([
        ['base-pay', '基本給'], ['allowance', '手当'], ['statutory-premium', '法定割増'],
      ] as const).map(([kind, label]) => {
        const entries = detail.lines.filter(line => line.kind === kind);
        return entries.length > 0 && <Stack key={kind} direction="row" gap={1} justifyContent="space-between" flexWrap="wrap">
          <Typography>{label}</Typography>
          <Typography>{exact(entries.reduce((sum, line) => sum + BigInt(line.units), BigInt(0)))}</Typography>
        </Stack>;
      })}
      <details {...disclosure?.('detail-lines')}>
        <summary>詳細内訳（{detail.lines.length}項目）</summary>
        {lines}
      </details>
    </> : lines}
  </Stack></PageSection>;
}
