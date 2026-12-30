import { AppButton } from '@/components/ui/AppButton';
import { PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import {
  formatVerifiedSeconds, formatVisitClock,
  type SelfVerifiedActuals, type SelfVerifiedDay,
} from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { actualVersionComparison, ownDayLinks } from '../ownMonthPresentation';
import type { SelfAttendanceMonth } from '../selfAttendanceMonth';
import type { ManualDailyComparison } from '@/features/attendance-v2/self-actuals/manualDailyComparison';
import { visitMonthPath } from '../../visit-gap-comparison/month/visitMonth';
import { SelfAttendanceFreshReadForm } from '../SelfAttendanceFreshReadForm';
import { observeWorkRuns } from '@/features/attendance-v2/work-gap/observedWorkRuns';
import { approvalProgress } from '@/features/attendance-v2/self-actuals/approvalProgress';
import { ObservedWorkRunsPanel } from '@/features/attendance-v2/work-gap/ObservedWorkRunsPanel';

const currentPath = '/app/attendance-v2/me/actuals';

function status(day: SelfVerifiedDay): string {
  switch (day.state) {
    case 'verified-work': return `承認済み実働：${formatVerifiedSeconds(day.seconds)}`;
    case 'confirmed-nonwork': return '非勤務確認済み：0時間';
    case 'pending': return `承認待ち（本人の提出値）：${formatVerifiedSeconds(day.seconds)}`;
    case 'remanded': return '差戻し。承認済みの実働には含まれません。';
    case 'future': return 'これからの日付';
    case 'unknown':
      switch (day.reason) {
        case 'visit-only': return '提供記録から、勤務全体の実働は確定できません。';
        case 'evidence-conflict': return '勤務と非勤務の根拠が一致せず、確認が必要です。';
        case 'source-unconfirmed': return '事業所の勤務の出典を確認できません。';
        case 'source-not-connected': return '選択された勤務の出典は未接続です。';
        case 'identity-unconfirmed': return 'この日の在籍や配属を確認できません。';
        case 'no-confirmed-evidence': return '承認済みの実働・非勤務の根拠は確認できません。';
        case 'recheck-required': return '実働の根拠が更新されたか、再確認が必要です。';
      }
  }
}

function SameStatusNavigation({ days, selected }: { days: readonly SelfVerifiedDay[]; selected: SelfVerifiedDay }) {
  if (selected.state !== 'pending' && selected.state !== 'remanded' && selected.state !== 'unknown') return null;
  const matches = days.filter(day => selected.state === 'unknown'
    ? day.state === 'unknown' && day.reason === selected.reason
    : day.state === selected.state);
  if (matches.length < 2) return null;
  const index = matches.indexOf(selected);
  const label = selected.state === 'pending' ? '承認待ち' : selected.state === 'remanded' ? '差戻し' : '同じ理由で未確認';
  return (
    <Stack component="nav" aria-label={`${label}の日の内訳`} spacing={0.5}>
      <Typography component="h3" variant="subtitle2">{label}の日（対象月 {index + 1} / {matches.length} 件）</Typography>
      <Stack direction="row" useFlexGap spacing={1} flexWrap="wrap">
        {[-1, 1].map(offset => {
          const day = matches[index + offset];
          if (!day) return null;
          const direction = offset < 0 ? '前' : '次';
          return (
            <AppButton key={day.date} variant="outlined" intent="secondary" sx={{ minHeight: 44 }}
              href={ownDayLinks(day.date).actual}
              aria-label={`${direction}の${label}の日（${day.date}）の内訳`}>
              {direction}の該当日（{Number(day.date.slice(8))}日）
            </AppButton>
          );
        })}
      </Stack>
    </Stack>
  );
}

function RunBoundaryNavigation({ result }: { result: SelfVerifiedActuals }) {
  // Use the same admitted, ordered JST month as the observation. A day between
  // two runs is a single destination, never evidence of rest or of a violation.
  const runs = observeWorkRuns(result.days).runs.filter(run => run.days > 1);
  const boundaries = result.days.filter((_, index, days) => runs.some(run =>
    (run.before === 'unconfirmed' && days[index + 1]?.date === run.startDate) ||
    (run.after === 'unconfirmed' && days[index - 1]?.date === run.endDate)));
  if (!boundaries.length) return null;
  return <Stack component="nav" aria-label="連続勤務の前後の未確認日" spacing={1}>
    <Typography component="h3" variant="subtitle2">連続して勤務を確認できた期間の前後にある未確認日</Typography>
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
      {boundaries.map(day => (
        <AppButton key={day.date} variant="outlined" intent="secondary" sx={{ minHeight: 44 }}
          href={ownDayLinks(day.date).actual}
          aria-current={day.date === result.selectedDate ? 'true' : undefined}
          aria-label={`${day.date}の未確認日の内訳：${status(day)}`}>
          {Number(day.date.slice(8))}日の内訳
        </AppButton>
      ))}
    </Stack>
  </Stack>;
}

function excessDuration(seconds: number) {
  return Math.floor(seconds / 60) + '分' + (seconds % 60 ? seconds % 60 + '秒' : '');
}

function DailyComparison({ value }: Readonly<{ value: ManualDailyComparison }>) {
  const pending = value.state === 'pending';
  return <Stack spacing={0.5}>
    <Typography component="h3" variant="subtitle1">
      {pending ? '承認待ちの日超過（暫定）' : '承認済み実働の日超過候補'}　{excessDuration(value.excessSeconds)}
    </Typography>
    {value.previousExcessSeconds !== null &&
      <Typography>過去の承認版の日超過候補　{excessDuration(value.previousExcessSeconds)}（加算しません）</Typography>}
    {pending && <Typography>この日は承認が終わるまで締めに使えません。</Typography>}
    <Typography variant="body2" color="text.secondary">
      通常勤務の規則と承認済みの暦に基づき、1日{formatVerifiedSeconds(value.limitSeconds)}を超えた実働を比較しています。
      週の超過は含みません。法定時間外労働や割増賃金は未確定です。
    </Typography>
  </Stack>;
}

export function SelfVerifiedActualsView({
  month, result, visitDutyDate, correctionDate, dailyComparison,
}: {
  month: SelfAttendanceMonth; result: SelfVerifiedActuals; visitDutyDate?: string; correctionDate?: string;
  dailyComparison?: ManualDailyComparison | null;
}) {
  const progress = approvalProgress(result.days);
  const selectedIndex = result.days.findIndex(day => day.date === result.selectedDate);
  const selected = result.days[selectedIndex];
  const version = selected ? actualVersionComparison(selected) : null;
  const historyDays = result.days.filter(day => actualVersionComparison(day) !== null);
  // The monthly read identifies the configured source, not visits or missing declarations.
  const visitDays = result.days.filter(day => day.state === 'unknown' && day.reason === 'visit-only');
  const comparisonPath = (date: string) => `/app/attendance-v2/visit-gap-comparison?month=${month.month}&date=${date}`;
  const reviewGroups = [
    { label: '差戻し', group: '差戻しの勤務日', days: result.days.filter(day => day.state === 'remanded') },
    { label: '承認待ち', group: '承認待ちの勤務日', days: result.days.filter(day => day.state === 'pending') },
    { label: '勤務・非勤務の根拠が不一致', group: '勤務・非勤務の根拠が一致しない日',
      days: result.days.filter(day => day.state === 'unknown' && day.reason === 'evidence-conflict') },
    { label: '実働の根拠を再確認', group: '実働の根拠の再確認が必要な日',
      days: result.days.filter(day => day.state === 'unknown' && day.reason === 'recheck-required') },
  ];
  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="マイ勤怠・実働の確認" description="承認済みの実働と、承認待ち・確認できない日を分けて表示します。" />
        <Stack spacing={3}>
          <Stack component="nav" aria-label="実働の対象月" direction="row" spacing={1} useFlexGap
            sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <AppButton variant="text" href={selected ? ownDayLinks(selected.date).myDay : `/app/attendance-v2/me?month=${month.month}`}>マイ勤怠に戻る</AppButton>
            {month.previousMonth && <AppButton variant="text" href={`${currentPath}?month=${month.previousMonth}`}>前の月</AppButton>}
            <Typography component="span" variant="subtitle1">{month.label}</Typography>
            {month.nextMonth && month.nextMonth <= '9999-11' &&
              <AppButton variant="text" href={`${currentPath}?month=${month.nextMonth}`}>次の月</AppButton>}
            <AppButton variant="text" href={currentPath}>表示できる最新月</AppButton>
            <SelfAttendanceFreshReadForm page="actuals" month={month} selectedDate={result.selectedDate} />
            <AppButton variant="outlined" href={`/app/attendance-v2/current-schedule?month=${month.month}`}
              sx={{ minHeight: 44 }}>同じ月の勤務予定</AppButton>
          </Stack>
          <SectionCard component="section" aria-labelledby="verified-actuals-month-title">
            <Stack spacing={1.5}>
              <Typography component="h2" variant="h6" id="verified-actuals-month-title">月の実働</Typography>
              {result.verifiedSubtotalSeconds === null ? (
                <Typography role="status">確認できた実働・非勤務はまだありません。0時間という意味ではありません。</Typography>
              ) : (
                <Typography role="status">
                  {result.coveredMonth ? '月の確認済み実働：' : '確認できた日だけの小計：'}
                  {formatVerifiedSeconds(result.verifiedSubtotalSeconds)}（{result.verifiedDayCount}日）
                </Typography>
              )}
              <Typography color="text.secondary">
                承認待ち、過去の承認版、提供記録だけの時間は足していません。この表示は月締めや給与の確定ではありません。
              </Typography>
              <Stack spacing={0.5} aria-label="現在版の承認状況">
                <Typography>承認待ちの提出時間：{progress.pendingDays > 0 ? formatVerifiedSeconds(progress.pendingSeconds) : '提出値なし'}（{progress.pendingDays}日）</Typography>
                <Typography>時間の承認率：{progress.timeApprovalPercent === null ? '算出できません' : `${progress.timeApprovalPercent}%`}</Typography>
                {progress.unresolvedDays > 0 && <Typography color="text.secondary">
                  時間が不明または差戻しの{progress.unresolvedDays}日は、承認待ち時間に加えていません。承認率の算出には確認が必要です。
                </Typography>}
              </Stack>
              {historyDays.length > 0 && <Box component="details">
                <Box component="summary" id="previous-actual-days"
                  sx={{ cursor: 'pointer', minHeight: 44, py: 1.25, scrollMarginTop: 12 }}>
                  過去の承認値を確認できる日（{historyDays.length}日）
                </Box>
                <Stack component="nav" aria-label="過去の承認値がある日の内訳" direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  {historyDays.map(({ date }) => <AppButton key={date} intent="secondary" variant="text"
                    href={ownDayLinks(date).actual} aria-current={date === selected?.date ? 'true' : undefined}
                    aria-label={`${date}の過去の承認値を確認`} sx={{ minHeight: 44 }}>{Number(date.slice(8))}日</AppButton>)}
                </Stack>
              </Box>}
              {reviewGroups.map(({ label, group, days }) => days.length > 0 && (
                <Stack component="nav" aria-label={group} key={label} spacing={0.5}>
                  <Typography component="h3" variant="subtitle2">{label}（{days.length}日）</Typography>
                  <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                    {days.map(({ date }) => (
                      <AppButton key={date} variant="outlined" intent="secondary" sx={{ minHeight: 44 }}
                        href={ownDayLinks(date).actual}
                        aria-current={date === selected?.date ? 'true' : undefined}
                        aria-label={`${date}の${label}の内訳`}>
                        {Number(date.slice(8))}日
                      </AppButton>
                    ))}
                  </Stack>
                </Stack>
              ))}
              <AppButton variant="outlined" href={`/app/attendance-v2/me/month-closure?month=${month.month}`}
                sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: { xs: 44, sm: 40 } }}>
                この月の締めの状態を確認する
              </AppButton>
              {visitDays.length > 0 && <>
                <AppButton variant="outlined" href={visitMonthPath + '?month=' + month.month}
                  sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>
                  訪問勤務を月別に照合する
                </AppButton>
                <Box component="details" key={month.month}>
                  <Box component="summary" sx={{ cursor: 'pointer', py: 1.5, minHeight: 44 }}>
                    提供記録が出典の日（{visitDays.length}日）から照合日を選ぶ
                  </Box>
                  <Stack component="nav" aria-label="提供記録の照合日" spacing={1}>
                    <Typography variant="body2" color="text.secondary">
                      提供記録が勤務の出典に設定された日です。訪問の有無や未申告・未解決の日数は分かりません。日付を選ぶと、その日の提供時間帯を照合できます。
                    </Typography>
                    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                      {visitDays.map(({ date }) => (
                        <AppButton key={date} variant="outlined" intent="secondary" sx={{ minHeight: 44 }}
                          href={comparisonPath(date)} aria-label={`${date}の提供記録を照合`}>
                          {Number(date.slice(8))}日
                        </AppButton>
                      ))}
                    </Stack>
                  </Stack>
                </Box>
              </>}
            </Stack>
          </SectionCard>
          <Stack spacing={1.5}>
            <ObservedWorkRunsPanel result={result} />
            <RunBoundaryNavigation result={result} />
          </Stack>
          {selected && (
            <SectionCard component="section" aria-labelledby="verified-actuals-selected-title">
              <Stack spacing={1.5}>
                <Typography component="h2" variant="h6" id="verified-actuals-selected-title" tabIndex={-1} sx={{ scrollMarginTop: 12 }}>
                  <time dateTime={selected.date}>{selected.date}</time> の内訳
                </Typography>
                <Typography>{status(selected)}</Typography>
                {dailyComparison?.date === selected.date && dailyComparison.state === selected.state &&
                  <DailyComparison value={dailyComparison} />}
                {dailyComparison === null && (selected.state === 'pending' || selected.state === 'verified-work') &&
                  <Typography variant="body2">この日の勤務、規則、暦を照合できるまで日超過の表示を保留しています。</Typography>}
                <Stack component="nav" aria-label="前後の日の内訳" direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>
                  {[-1, 1].map(offset => {
                    const neighbor = result.days[selectedIndex + offset];
                    if (!neighbor) return null;
                    const label = offset < 0 ? '前日' : '翌日';
                    return (
                      <AppButton key={neighbor.date} variant="text" href={ownDayLinks(neighbor.date).actual}
                        aria-label={`${label}（${neighbor.date}）の内訳`} sx={{ minHeight: 44 }}>
                        {label}（{Number(neighbor.date.slice(8))}日）
                      </AppButton>
                    );
                  })}
                </Stack>
                <SameStatusNavigation days={result.days} selected={selected} />
                {correctionDate === selected.date && (selected.state === 'remanded' || selected.state === 'pending') && (
                  <AppButton variant="outlined" href={`/app/attendance-v2/me/manual/${selected.date}/revision`}
                    sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>
                    {selected.state === 'remanded' ? '差戻しを確認して訂正する' : 'この日の訂正申請を確認する'}
                  </AppButton>
                )}
                {selected.state === 'verified-work' && <AppButton variant="outlined"
                  href={`/app/attendance-v2/me/approved-intervals?month=${month.month}&date=${selected.date}`}
                  sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: { xs: 44, sm: 40 } }}>
                  承認済みの勤務・休憩を確認する
                </AppButton>}
                {version && <Stack spacing={0.5}>
                  <Typography>過去の承認版（現在の合計には含みません）：{formatVerifiedSeconds(version.previous)}</Typography>
                  {version.change !== null && <Typography variant="body2">
                    {version.kind === 'approved' ? '承認済み実働の変更' : '今回の提出値との差（未承認）'}：
                    {version.change === 0 ? '変更なし' :
                      formatVerifiedSeconds(Math.abs(version.change)) + (version.change > 0 ? '増' : '減')}
                  </Typography>}
                  <AppButton intent="secondary" variant="text" href="#previous-actual-days"
                    sx={{ alignSelf: 'flex-start', minHeight: 44 }}>承認履歴の日付一覧に戻る</AppButton>
                </Stack>}
                <AppButton intent="secondary" variant="outlined" href={ownDayLinks(selected.date).confirmed}
                  sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>同じ日の確定予定・版を見る</AppButton>
                {selected.state === 'unknown' && selected.reason === 'visit-only' && (
                  <>
                    <Typography color="text.secondary">
                      承認を照合できた提供記録の時間帯だけを表示します。移動・内勤・休憩を含む勤務全体の証明ではありません。
                    </Typography>
                    {selected.verifiedVisits ? (
                      <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 3 }}>
                        {selected.verifiedVisits.map(([start, end], index) => (
                          <Typography component="li" key={`${start}-${end}-${index}`}>
                            {formatVisitClock(start)}〜{formatVisitClock(end)}
                          </Typography>
                        ))}
                      </Stack>
                    ) : <Typography>この日に表示できる提供時間帯は確認できませんでした。</Typography>}
                    <AppButton variant="outlined"
                      href={comparisonPath(selected.date)}
                      sx={{ alignSelf: 'flex-start' }}>提供記録の時間帯を照合</AppButton>
                    {visitDutyDate === selected.date && <>
                      <Typography variant="body2" color="text.secondary">
                        提供時間と勤務時間が異なるときは、記録作成や移動などを含む当日の申告を確認してください。提供記録や請求は変更されません。
                      </Typography>
                      <AppButton variant="outlined" href={`/app/attendance-v2/me/visit-duty?date=${selected.date}`}
                        sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>
                        この日の訪問勤務申告を開く
                      </AppButton>
                    </>}
                  </>
                )}
              </Stack>
            </SectionCard>
          )}
          <SectionCard component="section" aria-labelledby="verified-actuals-days-title">
            <Stack spacing={1.5}>
              <Typography component="h2" variant="h6" id="verified-actuals-days-title">日別の確認状況</Typography>
              <Stack component="ul" role="list" spacing={0.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                {result.days.map(day => {
                  const dayStatus = status(day);
                  return (
                    <Stack component="li" key={day.date} sx={{ minWidth: 0 }}>
                      <AppButton variant="text" href={ownDayLinks(day.date).actual}
                        aria-current={day.date === result.selectedDate ? 'true' : undefined}
                        aria-label={`${day.date}の内訳：${dayStatus}`}
                        sx={{ width: '100%', minHeight: 44, minWidth: 0, px: 1, py: 0.75,
                          justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                        <Stack component="span" direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.25, sm: 1.5 }}
                          sx={{ width: '100%', minWidth: 0, alignItems: { xs: 'flex-start', sm: 'baseline' } }}>
                          <Typography component="span" variant="body2" sx={{ fontWeight: 'medium', flexShrink: 0 }}>
                            <time dateTime={day.date}>{day.date}</time>の内訳：
                          </Typography>
                          <Typography component="span" variant="body2" color="text.primary"
                            sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{dayStatus}</Typography>
                        </Stack>
                      </AppButton>
                    </Stack>
                  );
                })}
              </Stack>
            </Stack>
          </SectionCard>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
