import 'server-only';

import { EmptyState, SectionCard } from '@/components/ui/Layout';
import { Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@/components/ui/mui';
import { loadPayrollTrialPreview, type PayrollTrialAdapters, type PayrollTrialSelection, type PayrollTrialView } from './loadPayrollTrialPreview';

const jstTimestamp = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' });
const yen = new Intl.NumberFormat('ja-JP');
const hourInSeconds = BigInt(3_600);

function exactYen(numerator: string): string {
  const n = BigInt(numerator);
  const negative = n < BigInt(0);
  const magnitude = negative ? -n : n;
  const whole = magnitude / hourInSeconds;
  const fraction = magnitude % hourInSeconds;
  const sign = negative ? '−' : '';
  if (!fraction) return `${sign}${yen.format(whole)}円`;
  if (!whole) return `${sign}${fraction}/3600円`;
  return `${sign}（${yen.format(whole)}円と${fraction}/3600円）`;
}

function workDuration(seconds: number) {
  return `${Math.floor(seconds / 3_600)}時間${Math.floor(seconds / 60) % 60}分${seconds % 60 ? `${seconds % 60}秒` : ''}`;
}

/**
 * Server-rendered entry for a future authenticated admin route. Dependencies are
 * supplied server-side only; the selector route has no fallback amount reader.
 */
export async function PayrollTrialWorkspace({ selection, adapters }: {
  selection: PayrollTrialSelection;
  adapters?: PayrollTrialAdapters;
}) {
  return <PayrollTrialContent view={await loadPayrollTrialPreview(selection, adapters)} />;
}

export function PayrollTrialContent({ view }: { view: PayrollTrialView }) {
  if (view.state === 'unavailable') return <EmptyState title="給与の試算は表示できません" />;
  if (view.state === 'held') {
    const description = view.reason === 'missing-finalized'
      ? 'この対象月の現在の確定実績を確認できないため、金額は表示しません。'
      : view.reason === 'missing-authoritative-sources'
        ? '勤務の確定版は確認できました。適用単価と元データの版を照合できないため、金額は表示しません。'
        : '現在の確定実績と比較条件を確認できないため、金額は表示しません。';
    return <EmptyState title="試算保留" description={description} />;
  }
  const rows = [
    { label: '確定実績分', value: view.actual },
    ...(view.forecast ? [
      { label: '残りの予定分（見込み）', value: view.forecast.remainder },
      { label: '月の見込み（確定実績＋残りの予定）', value: view.forecast.combined },
    ] : []),
  ];
  return (
    <SectionCard>
      <Stack spacing={2}>
        <Typography component="h2" variant="h6">時給変更による基本給の試算</Typography>
        <Typography variant="body2">対象月：{view.month} ／ 実績の基準：{jstTimestamp.format(view.asOfEpochSecond * 1_000)}（日本時間）</Typography>
        <Typography variant="body2">
          {view.differenceReason === 'hourly_rate_change'
            ? '同じ勤務時間に比較元と変更案の時給を適用しています。'
            : '比較元と変更案で時給は同じです。'}
        </Typography>
        <TableContainer sx={{ minWidth: 0, overflowX: 'auto' }} role="region" aria-label="基本給試算の内訳" tabIndex={0}>
          <Table size="small" aria-label="基本給試算の内訳">
            <TableHead>
              <TableRow>
                <TableCell scope="col">区分</TableCell><TableCell scope="col">時間</TableCell>
                <TableCell scope="col" align="right">比較元</TableCell><TableCell scope="col" align="right">変更案</TableCell>
                <TableCell scope="col" align="right">差額</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map(({ label, value }) => (
                <TableRow key={label}>
                  <TableCell component="th" scope="row">{label}</TableCell>
                  <TableCell>{workDuration(value.paidSeconds)}</TableCell>
                  <TableCell align="right">{exactYen(value.baseline)}</TableCell>
                  <TableCell align="right">{exactYen(value.proposed)}</TableCell>
                  <TableCell align="right">{exactYen(value.difference)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {!view.forecast && <Typography role="status" variant="body2">残りの予定を確認できないため、月の見込みは表示しません。</Typography>}
        <Typography variant="body2">
          この画面は基本給の試算のみです。割増・手当・最低賃金の検査、正式な給与額の確定、出力・送信は行いません。
        </Typography>
      </Stack>
    </SectionCard>
  );
}
