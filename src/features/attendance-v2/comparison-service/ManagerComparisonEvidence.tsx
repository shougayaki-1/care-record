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
type Measure = ReferenceView['startedWeek']['daily'];
const labels = { startedWeek: '候補A：始業週', calendarWeek: '候補B：暦週分割' } as const;
const lanes = ['startedWeek', 'calendarWeek'] as const;
const candidateParts = [
  ['daily', '日次超過（D）'],
  ['additionalWeekly', '追加週次（U）'],
] as const;
const referenceParts = [
  ['independentWeekly', '独立週次（W）'],
  ['dailyWeeklyIntersection', '日次と独立週次の重複'],
  ['dailyWeeklyUnion', '日次と独立週次の和集合'],
] as const;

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

function Breakdown({ reference, kind }: Readonly<{ reference: ReferenceView; kind: 'candidate' | 'reference' }>) {
  const isCandidate = kind === 'candidate';
  const parts = isCandidate ? candidateParts : referenceParts;
  const title = isCandidate ? '候補の内訳' : '参考値（候補には加算しません）';
  return (
    <Stack component="section" aria-label={title} spacing={1}>
      <Typography component="h4" variant="subtitle1">{title}</Typography>
      {!isCandidate && <Typography variant="body2">独立週次は日次超過を含めて週の時間を数えた結果です。和集合は双方の重複を一度だけ数えます。</Typography>}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' } }}>
        {lanes.map(lane => (
          <Box key={lane} component="section" aria-label={labels[lane] + (isCandidate ? 'の内訳' : 'の参考値')}
            sx={{ minWidth: 0, overflowWrap: 'anywhere', borderTop: 1, borderColor: 'divider', pt: 1 }}>
            <Typography component="h5" variant="subtitle2">{labels[lane]}</Typography>
            <Box component="dl" sx={{ m: 0 }}>
              {parts.map(([field, label]) => (
                <Box key={field} sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 1, py: 0.5 }}>
                  <Typography component="dt" variant="body2">{label}</Typography>
                  <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>
                    {duration(reference[lane][field].seconds)}
                  </Typography>
                </Box>
              ))}
            </Box>
          </Box>
        ))}
      </Box>
    </Stack>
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
      {lanes.map(lane => (
        <Typography key={lane} variant="body2">
          {labels[lane]}：{duration(reference[lane].seconds)}
          {v1.status === 'reference-only' &&
            (v1.relation[lane] === 'equal' ? '（従来集計と対象区間が一致）' : '（従来集計と対象区間に差あり）')}
        </Typography>
      ))}
      {v1.status === 'reference-only' && (v1.relation.startedWeek === 'different' || v1.relation.calendarWeek === 'different') && (
        <Typography variant="body2">合計が同じでも対象区間が異なることがあります。この照合だけでは差の原因を確定できません。</Typography>
      )}
      <Breakdown reference={reference} kind="candidate" />
      <Breakdown reference={reference} kind="reference" />
      <Box component="details" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <Box component="summary" sx={{ cursor: 'pointer', py: 1.5 }}>対象区間を確認（日本時間）</Box>
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          {v1.status === 'reference-only' && <MeasureIntervals title="従来集計の観測区間（参考）" measure={v1.observation} />}
          {lanes.map(lane => (
            <Stack key={lane} spacing={1}>
              <MeasureIntervals title={labels[lane]} measure={reference[lane]} />
              {candidateParts.map(([field, label]) => (
                <MeasureIntervals key={field} title={labels[lane] + 'の' + label} measure={reference[lane][field]} />
              ))}
              {referenceParts.map(([field, label]) => (
                <MeasureIntervals key={field} title={labels[lane] + 'の参考値・' + label} measure={reference[lane][field]} />
              ))}
            </Stack>
          ))}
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
          {view.warnings && <Stack spacing={1} role="status">
            {view.warnings.overlap > 0 && <Typography color="warning.main">
              業務の重複が{duration(view.warnings.overlap)}あります。実働は一度だけ計上し、配賦は保留しています。
            </Typography>}
            {view.warnings.interrupted > 0 && <Typography color="warning.main">
              休憩中の業務{duration(view.warnings.interrupted)}は実働に含めました。休憩の中断を確認してください。
            </Typography>}
            {view.warnings.shortages.map(({ day, seconds }) => <Typography key={day} color="warning.main">
              {time.format(day * 1000).split(' ')[0]}の確認済み休憩が{duration(seconds)}不足しています。実働からは差し引いていません。
            </Typography>)}
          </Stack>}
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
