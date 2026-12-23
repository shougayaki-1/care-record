import { EmptyState, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import type { ManagerComparisonPageView } from './readManagerComparisonPage';

const notes = {
  coverage: '比較対象の事業所・使用者と、対象期間・境界週の網羅を確認できません。',
  versions: '実績・暦・規程の現在版が一致した状態で取得できません。',
  'confirmed-evidence': '実績区間の確認または同一勤務の根拠が不足しています。',
  calendar: '対象期間の休日区分を承認済みの暦から確認できません。',
  rule: '事業所・対象者・対象期間に適用する比較規程を確認できません。',
  range: '比較範囲または表示件数を確認できません。部分的な根拠は表示しません。',
} satisfies Record<Extract<ManagerComparisonPageView, { status: 'held' }>['reason'], string>;
const time = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

type ReferenceView = Extract<ManagerComparisonPageView, { status: 'anonymous-comparison' }>['referenceComparison'];
type Measure = ReferenceView['startedWeek'];
const labels = { startedWeek: '候補A：始業週', calendarWeek: '候補B：暦週分割' } as const;

function duration(seconds: number): string {
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor(seconds % 3_600 / 60);
  const rest = seconds % 60;
  return [hours ? `${hours}時間` : '', minutes || !seconds ? `${minutes}分` : '',
    rest ? `${rest}秒` : ''].join('');
}

function MeasureIntervals({ title, measure }: { title: string; measure: Measure }) {
  return (
    <Box component="section" aria-label={title} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <Typography component="h4" variant="subtitle2">{title}：{duration(measure.seconds)}</Typography>
      {measure.intervals.length ? (
        <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
          {measure.intervals.map(({ startSecond, endSecond }) => (
            <Typography key={startSecond} component="li" variant="body2">
              {time.format(startSecond * 1000)}〜{time.format(endSecond * 1000)}
            </Typography>
          ))}
        </Box>
      ) : <Typography variant="body2">対象の区間なし</Typography>}
    </Box>
  );
}

function LegacyReference({ reference }: Readonly<{ reference: ReferenceView }>) {
  const { v1 } = reference;
  return (
    <Stack component="section" spacing={1} aria-label="従来集計と時間外候補の照合">
      <Typography component="h3" variant="subtitle1">従来集計と時間外候補の照合</Typography>
      <Typography variant="body2">
        候補A・Bはいずれも日次超過（D）と日次超過を除いた追加週次（U）の合計です。
        A・Bを足さず、従来集計の観測値とも区別します。
      </Typography>
      <Typography variant="body2">
        {v1.status === 'reference-only'
          ? `従来集計の観測値（参考）：${duration(v1.observation.seconds)}`
          : '従来集計の観測値は未取得です。0分や一致とはみなしません。'}
      </Typography>
      {(['startedWeek', 'calendarWeek'] as const).map(lane => (
        <Typography key={lane} variant="body2">
          {labels[lane]}：{duration(reference[lane].seconds)}
          {v1.status === 'reference-only' &&
            (v1.relation[lane] === 'equal' ? '（従来集計と対象区間が一致）' : '（従来集計と対象区間に差あり）')}
        </Typography>
      ))}
      {v1.status === 'reference-only' && (v1.relation.startedWeek === 'different' || v1.relation.calendarWeek === 'different') && (
        <Typography variant="body2">合計が同じでも対象区間が異なることがあります。この照合だけでは差の原因を確定できません。</Typography>
      )}
      <Box component="details">
        <Box component="summary" sx={{ cursor: 'pointer' }}>対象区間を確認（日本時間）</Box>
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          {v1.status === 'reference-only' && <MeasureIntervals title="従来集計の観測区間（参考）" measure={v1.observation} />}
          <MeasureIntervals title={labels.startedWeek} measure={reference.startedWeek} />
          <MeasureIntervals title={labels.calendarWeek} measure={reference.calendarWeek} />
        </Stack>
      </Box>
    </Stack>
  );
}

export function ManagerComparisonEvidence({ view }: Readonly<{
  view: Exclude<ManagerComparisonPageView, { status: 'unavailable' }>;
}>) {
  return (
    <SectionCard role="region" aria-label="匿名の比較根拠">
      <Typography component="h2" variant="h6">匿名の比較根拠</Typography>
      <Typography variant="body2" color="text.secondary">
        正規化実働の比較用です。事業所別の業務時間や配賦、過去の暦・規則版は確認できません。
        正式な勤怠・割増・給与、承認操作には使いません。
      </Typography>
      {view.status === 'held' ? (
        <EmptyState title="比較を保留しています" description={notes[view.reason]} />
      ) : (
        <Stack spacing={2} sx={{ mt: 1.5 }}>
          <LegacyReference reference={view.referenceComparison} />
          {view.intervals.length === 0 ? (
            <EmptyState title="確認対象の区間はありません" description="確認済みの対象範囲の結果です。" />
          ) : (
            <Stack component="ul" spacing={1.5} sx={{ mb: 0, pl: 2.5, minWidth: 0 }}>
              {view.intervals.map(interval => (
                <Box component="li" sx={{ minWidth: 0, overflowWrap: 'anywhere' }} key={interval.key}>
                  <Typography component="p" variant="subtitle2">{interval.kind === 'confirmed-work' ? '正規化実働の確認済み区間' : '確認済み休憩区間'}</Typography>
                  <Typography variant="body2">
                    {time.format(interval.startSecond * 1000)}〜{time.format(interval.endSecond * 1000)}（日本時間）
                  </Typography>
                </Box>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </SectionCard>
  );
}
