import { SectionCard } from '@/components/ui/Layout';
import { Stack, Typography } from '@/components/ui/mui';
import type { SelfVerifiedActuals } from '../self-actuals/selfVerifiedActuals';
import { observeWorkRuns, type ObservedRunBoundary } from './observedWorkRuns';

const boundaryText: Readonly<Record<ObservedRunBoundary, string>> = {
  'confirmed-nonwork': '非勤務確認済みの日',
  unconfirmed: '未確認の日（非勤務とはみなしません）',
  future: 'これからの日付',
  'outside-month': '対象月外（未照合）',
};

/** Only already visible self-month days are used; this is not an employer-wide
 * work safety or authorization decision. No extra request is triggered. */
export function ObservedWorkRunsPanel({ result }: { result: SelfVerifiedActuals }) {
  const observation = observeWorkRuns(result.days);
  const multipleDayRuns = observation.runs.filter(run => run.days > 1);
  const completeNonwork = result.coveredMonth && observation.confirmedNonworkDays === result.days.length;
  return <SectionCard component="section" aria-labelledby="observed-work-runs-title">
    <Stack spacing={1.5}>
      <Typography component="h2" variant="h6" id="observed-work-runs-title">連続して勤務が確認できた日</Typography>
      {observation.longestObservedDays !== null
        ? <Typography>この表示範囲で最長：{observation.longestObservedDays}日（確認済みの日だけ）</Typography>
        : <Typography role="status">{completeNonwork
          ? 'この対象月の日別記録はすべて非勤務確認済みです。'
          : 'この表示範囲では勤務日がまだ確認できません。勤務なしという意味ではありません。'}</Typography>}
      <Typography variant="body2" color="text.secondary">確認済みの非勤務 {observation.confirmedNonworkDays}日、未確認 {observation.unconfirmedDays}日、これからの日付 {observation.futureDays}日</Typography>
      {multipleDayRuns.length > 0 && <Stack component="ul" spacing={1} sx={{ my: 0, pl: 3 }}>
        {multipleDayRuns.map(run => <Stack component="li" key={run.startDate} spacing={0.25}>
          <Typography><time dateTime={run.startDate}>{run.startDate}</time>〜<time dateTime={run.endDate}>{run.endDate}</time>：{run.days}日</Typography>
          <Typography variant="body2" color="text.secondary">前：{boundaryText[run.before]}、後：{boundaryText[run.after]}</Typography>
        </Stack>)}
      </Stack>}
      <Typography variant="body2" color="text.secondary">承認待ち・差戻し・以前の承認版・勤務予定・休暇申請は勤務日として数えていません。非勤務の確認は休暇取得や法定休日を証明しません。不明な日や月の境界で表示を区切るため、実際の連続勤務日数がこれより長い可能性があります。</Typography>
      <Typography variant="body2">勤務間隔・正式な連勤判定・36協定の上限は未評価です。全期間の実働、適用規程・協定が確認できていないため、この表示は違反なしやシフト確定の判断には使用できません。</Typography>
    </Stack>
  </SectionCard>;
}
