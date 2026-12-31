import { outlook, outlookAmounts, type Outlook } from './hourlyOutlook';
import { workDuration } from '@/features/attendance-v2/payroll-trial/payrollPresentation';
import { consistent } from './grossEvidence';
import { AppButton } from '@/components/ui';
import { z } from 'zod';
import { readEvidence } from '../../evidence';
import { Stack, Typography } from '@/components/ui/mui';
import { publishedComparison } from '../../publishedComparison';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

function HourlyOutlook({ row }: { row: Outlook }) {
  const yen = outlookAmounts(row);
  const time = new Date(row.second * 1000).toISOString().slice(11, 19);
  return <Stack component="section" aria-labelledby="outlook-title" spacing={1} sx={{ overflowWrap: 'anywhere' }}>
    <Typography id="outlook-title" component="h2" variant="h6">控除前の見込み　{yen.total}</Typography>
    <Typography>{row.from} 〜 {row.through}（{row.asOf} {time} 日本時間時点）</Typography>
    <Typography>見込み用の時給　{row.hourly.toLocaleString('ja-JP')}円</Typography>
    <Typography>実績　{workDuration(row.worked)}　{yen.actual}</Typography>
    <Typography>残りの予定　{workDuration(row.remaining)}　{yen.planned}</Typography>
    <Typography>手当　{yen.allowance}</Typography>
    <Typography variant="body2">実績と重なる予定は除いています。見込みは確定額ではありません。上の比較額には加算しません。</Typography>
  </Stack>;
}

function explanation([base, qualification, visits, visitRate, , seconds, hourly, , shifts, shiftRate, , travel]: number[], href?: string) {
  const yen = (amount: number) => amount.toLocaleString('ja-JP') + '円';
  const rows = [
    ['基本給', '承認済みの固定額 ' + yen(base)],
    ['資格手当', '承認済みの固定額 ' + yen(qualification)],
    ['訪問手当', visits + '件 × ' + yen(visitRate)],
    ['時間外手当', seconds + '秒 ÷ 3,600 × ' + yen(hourly)],
    ['夜勤手当', shifts + '回 × ' + yen(shiftRate)],
    ['交通費', '承認済みの金額 ' + yen(travel)],
  ];
  return <Stack spacing={1}>
    <Typography component="h2" variant="subtitle1">算定根拠</Typography>
    {rows.map(([label, text], index) => <details key={label}>
      <summary>{label}の根拠</summary><Typography>{text}</Typography>
      {href && <AppButton href={href + '#' + ['base','qualification','visit','overtime','night','travel'][index]}>
        {label}の適用版と出典
      </AppButton>}
    </details>)}
  </Stack>;
}

export default async function Page({ params }: { params: Promise<{ decision: string }> }) {
  const { decision } = await params;
  const available = await readEvidence(decision, 'gross_lines', z.object({ close: z.number().int().positive(), outlook: outlook.optional() })).catch(() => null);
  const estimate = available?.evidence.outlook;
  return publishedComparison(decision, 'gross_lines', '自分の支給明細（比較用）',
    '控除前の比較額です。支給の確定や振込には使用しません。', [
      ['基本給', 'yen'], ['資格手当', 'yen'],
      ['訪問回数', 'visits'], ['訪問単価', 'yen'], ['訪問手当', 'yen'],
      ['時間外勤務', 'seconds'], ['時間外単価（1時間）', 'yen'], ['時間外手当', 'yen'],
      ['夜勤回数', 'shifts'], ['夜勤単価', 'yen'], ['夜勤手当', 'yen'],
      ['交通費', 'yen'], ['支給合計', 'yen'],
    ], consistent, values => <>
      {explanation(values, available && values.every((v,i) => v === available.comparison.measures[i]) && available.comparison.measures.length === values.length ? '/app/attendance-v2/me/gross-lines/' + decision + '/evidence' : undefined)}
      {available && <AppButton href={'/app/attendance-v2/me/gross-lines/' + decision + '/evidence'}>締め版と算定対象を確認</AppButton>}
      {estimate && available && estimate.asOf === available.comparison.day
        && available.comparison.measures.length === values.length && values.every((v, i) => v === available.comparison.measures[i])
        && <HourlyOutlook row={estimate} />}
    </>);
}
