import type { ReactNode } from 'react';
import { EmptyState, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@/components/ui/mui';
import type { compareSyntheticDutyBoundaries } from '../../../../scripts/testing/overtime-duty-boundary-comparison';

export type AttendanceBoundaryComparisonResult = ReturnType<typeof compareSyntheticDutyBoundaries>;
type Available = Extract<AttendanceBoundaryComparisonResult, { status: 'comparison-only' }>;
type Candidate = Available['startedWeek'] | Available['calendarWeek'];

const A = '候補A：始業週';
const B = '候補B：暦週分割';
const reasons = {
  coverage: '比較に必要な週の記録が不足しています。',
  window: '比較期間の開始・終了が週の境界と一致していません。',
  thresholds: '日・週の比較条件を確認できません。',
  'work-intervals': '比較期間外または重複・不正な区間があります。',
  duty: '勤務の開始時刻または同一勤務のつながりを確認できません。',
  calendar: '日本時間の暦・週起算・深夜帯の比較条件を確認できません。',
} satisfies Record<Extract<AttendanceBoundaryComparisonResult, { status: 'incomplete' }>['reason'], string>;

const primaryMeasures = [
  { key: 'daily', title: '日次超過（D）' },
  { key: 'additionalWeekly', title: '日次超過を除いた追加週次（U）' },
  { key: 'ordinaryOvertimeCandidate', title: '比較用の時間外候補（D＋U）' },
] as const;
const referenceMeasures = [
  { key: 'independentWeekly', title: '独立週次（W）' },
  { key: 'dailyWeeklyIntersection', title: '日次と独立週次の重複（D ∩ W）' },
  { key: 'dailyWeeklyUnion', title: '日次と独立週次の和集合（D ∪ W）' },
] as const;
type Measure = (typeof primaryMeasures | typeof referenceMeasures)[number];

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = seconds % 60;
  return [
    hours ? `${hours}時間` : '',
    minutes || !seconds ? `${minutes}分` : '',
    remainder ? `${remainder}秒` : '',
  ].join('');
}

const jst = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function Interval({ startSecond, endSecond }: Candidate['daily']['intervals'][number]) {
  return <>{jst.format(startSecond * 1000)} 〜 {jst.format(endSecond * 1000)}</>;
}

function ComparisonTable({ label, firstColumn, children }: {
  label: string;
  firstColumn: string;
  children: ReactNode;
}) {
  return (
    <TableContainer
      role="region"
      aria-label={label}
      tabIndex={0}
      sx={{
        minWidth: 0,
        maxWidth: '100%',
        overflowX: 'auto',
        '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
      }}
    >
      <Table size="small" aria-label={label} sx={{ tableLayout: 'fixed', '& td, & th': { overflowWrap: 'anywhere', px: { xs: 1, sm: 2 } } }}>
        <TableHead>
          <TableRow>
            <TableCell scope="col" sx={{ width: '42%' }}>{firstColumn}</TableCell>
            <TableCell scope="col">{A}</TableCell>
            <TableCell scope="col">{B}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>{children}</TableBody>
      </Table>
    </TableContainer>
  );
}

function Measures({ result, rows, label }: { result: Available; rows: readonly Measure[]; label: string }) {
  return (
    <ComparisonTable label={label} firstColumn="項目">
      {rows.map(({ key, title }) => (
        <TableRow key={key}>
          <TableCell component="th" scope="row">{title}</TableCell>
          <TableCell>{formatDuration(result.startedWeek[key].seconds)}</TableCell>
          <TableCell>{formatDuration(result.calendarWeek[key].seconds)}</TableCell>
        </TableRow>
      ))}
    </ComparisonTable>
  );
}

function Evidence({ candidate, label }: { candidate: Candidate; label: string }) {
  return (
    <Box component="section" aria-label={label} sx={{ minWidth: 0, flex: 1 }}>
      <Typography component="h4" variant="subtitle2">{label}</Typography>
      <Box component="dl" sx={{ m: 0 }}>
        {([...primaryMeasures, ...referenceMeasures] as const).map(({ key, title }) => (
          <Box key={key} sx={{ mt: 1 }}>
            <Typography component="dt" variant="body2" fontWeight="bold">{title}</Typography>
            <Box component="dd" sx={{ m: 0 }}>
              {candidate[key].intervals.length > 0 ? (
                <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                  {candidate[key].intervals.map((span) => (
                    <Typography component="li" variant="body2" key={span.startSecond}>
                      <Interval {...span} />
                    </Typography>
                  ))}
                </Box>
              ) : <Typography variant="body2">該当区間なし</Typography>}
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

// Totals are presentation-only; a minute-level V1 observation does not contain
// the V1 time intervals or a verified attribution. Do not infer either from it.
function LegacyTotalComparison({ result, syntheticLegacyTotalMinutes }: {
  result: Available;
  syntheticLegacyTotalMinutes?: number;
}) {
  if (syntheticLegacyTotalMinutes === undefined) return null;
  return (
    <Box component="section" aria-label="従来集計と候補の合計差">
      <Typography component="h3" variant="subtitle1">従来集計と候補の合計差</Typography>
      <Typography variant="body2">従来集計の観測合計（分単位）：{formatDuration(syntheticLegacyTotalMinutes * 60)}</Typography>
      <ComparisonTable label="候補から従来集計を引いた差" firstColumn="比較項目">
        <TableRow>
          <TableCell component="th" scope="row">時間外候補（D＋U）</TableCell>
          {(['startedWeek', 'calendarWeek'] as const).map((lane) => {
            const difference = result[lane].ordinaryOvertimeCandidate.seconds - syntheticLegacyTotalMinutes * 60;
            return <TableCell key={lane}>{difference === 0
              ? '同じ合計（0分差）'
              : `${difference > 0 ? '+' : '−'}${formatDuration(Math.abs(difference))}`}</TableCell>;
          })}
        </TableRow>
      </ComparisonTable>
      <Typography variant="body2">差は候補から従来集計を引いた値です。従来集計の対象区間は未照合です。合計が一致しても対象区間の一致や正式切替を意味しません。</Typography>
    </Box>
  );
}

// Read-only view for synthetic #283 comparisons. No data fetching, workload
// calculation, V1 interval inference, adoption action or legal determination.
export function AttendanceBoundaryComparison({ result, syntheticLegacyTotalMinutes }: {
  result: AttendanceBoundaryComparisonResult;
  syntheticLegacyTotalMinutes?: number;
}) {
  const changedAssignment = result.status === 'comparison-only'
    ? result.dutyParts.filter((part) => part.kind === 'work' && part.startedWeekStartSecond !== part.calendarWeekStartSecond)
    : [];

  return (
    <SectionCard>
      <Stack spacing={2}>
        <Typography component="h2" variant="h6">週境界の時間外比較（合成データ）</Typography>
        <Typography variant="body2">
          候補Aは連続勤務を始業週にまとめ、候補Bは日本時間の暦週境界で分けます。
          どちらも比較用です。{syntheticLegacyTotalMinutes === undefined && '従来集計との照合は含みません。'}正式な勤怠・給与計算には使えません。
        </Typography>
        {result.status === 'incomplete' ? (
          <EmptyState title="比較保留" description={`${reasons[result.reason]} 比較値は表示しません。`} />
        ) : (
          <>
            {result.dutyParts.length === 0 && (
              <Typography variant="body2">入力された勤務はありません。合成入力の対象期間内で0分です。</Typography>
            )}
            <Measures result={result} rows={primaryMeasures} label="時間外の比較候補" />
            <Typography variant="body2">
              日次超過（D）に、その区間を除いて求めた追加週次（U）を足した比較値です。
              下の参考値は足し合わせないでください。
            </Typography>
            <Measures result={result} rows={referenceMeasures} label="重複確認のための参考値" />
            <LegacyTotalComparison result={result} syntheticLegacyTotalMinutes={syntheticLegacyTotalMinutes} />

            <Box component="section" aria-label="週帰属が異なる実働区間">
              <Typography component="h3" variant="subtitle1">週帰属が異なる実働区間</Typography>
              {changedAssignment.length > 0 ? (
                <>
                  <Typography variant="body2">同じ実働が異なる週に入る箇所です。候補欄は各週の開始日時です（日本時間）。</Typography>
                  <ComparisonTable label="異なる週帰属の根拠" firstColumn="実働区間（日本時間）">
                    {changedAssignment.map((part) => (
                      <TableRow key={part.startSecond}>
                        <TableCell component="th" scope="row"><Interval {...part} /></TableCell>
                        <TableCell>{jst.format(part.startedWeekStartSecond * 1000)}</TableCell>
                        <TableCell>{jst.format(part.calendarWeekStartSecond * 1000)}</TableCell>
                      </TableRow>
                    ))}
                  </ComparisonTable>
                </>
              ) : <Typography variant="body2">この入力では週の帰属が異なる実働区間はありません。</Typography>}
            </Box>

            <Box component="details">
              <Box component="summary" sx={{
                cursor: 'pointer', py: 1.5,
                '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
              }}>日次・週次の対象区間を確認（日本時間）</Box>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 1 }}>
                <Evidence candidate={result.startedWeek} label={A} />
                <Evidence candidate={result.calendarWeek} label={B} />
              </Stack>
            </Box>

            {result.months.length > 0 && (
              <Box component="section" aria-label="発生月別の内訳">
                <Typography component="h3" variant="subtitle1">発生月別の内訳（日本時間）</Typography>
                <Typography variant="body2">実際に区間が発生した暦月の内訳です。給与期間への配賦ではありません。</Typography>
                <Stack component="ul" spacing={1.5} sx={{ listStyle: 'none', p: 0, mb: 0 }}>
                  {result.months.map((month) => (
                    <Box component="li" key={`${month.year}-${month.month}`} sx={{ borderTop: 1, borderColor: 'divider', pt: 1 }}>
                      <Typography component="h4" variant="subtitle2">{month.year}年{month.month}月</Typography>
                      <Typography variant="body2">
                        実働 {formatDuration(month.workedSeconds)} ／ 確認済み休憩 {formatDuration(month.confirmedBreakSeconds)}
                        {' ／ '}日次超過（D） {formatDuration(month.dailySeconds)} ／ 深夜 {formatDuration(month.nightSeconds)}
                      </Typography>
                      <Typography variant="body2">
                        追加週次（U）：A {formatDuration(month.startedWeekAdditionalSeconds)} ／ B {formatDuration(month.calendarWeekAdditionalSeconds)}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              </Box>
            )}
          </>
        )}
      </Stack>
    </SectionCard>
  );
}
