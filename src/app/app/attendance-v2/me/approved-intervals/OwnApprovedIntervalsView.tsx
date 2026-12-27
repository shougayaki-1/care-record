import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import type { OwnApprovedIntervals } from '@/features/attendance-v2/self-actuals/ownApprovedIntervals';
import { formatVerifiedSeconds, formatVisitClock } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';

const otherText: Record<Exclude<OwnApprovedIntervals['state'], 'approved'>, string> = {
  'not-approved': '承認を待っているため、現在の承認済み区間は表示しません。',
  remanded: '差し戻されたため、現在の承認済み区間は表示しません。',
  nonwork: '確認済みの非勤務日です。勤務・休憩の区間はありません。',
  future: 'この日はまだ到来していません。',
  'visit-reference': '提供記録を参照する日です。承認済み手入力の区間とは別に、同じ日の実働画面を確認してください。',
  unavailable: '現在、承認済み区間を確認できません。勤務がなかったという意味ではありません。',
};

export function OwnApprovedIntervalsView({ month, date, view, canCorrect }: {
  month: string; date: string; view: OwnApprovedIntervals; canCorrect?: boolean;
}) {
  const actuals = `/app/attendance-v2/me/actuals?month=${month}&date=${date}`;
  return <PageLayout>
    <PageBody maxWidth={760}>
      <PageHeader title="承認済みの勤務・休憩を確認" description="手入力で提出し、いま承認済みの範囲を確認します。" />
      <PageSection component="section" aria-labelledby="approved-day-interval-title">
        <Stack spacing={2}>
          <Typography component="h2" variant="subtitle1" id="approved-day-interval-title">
            <time dateTime={date}>{date}</time> の区間（日本時間）
          </Typography>
          {view.state === 'approved' ? <>
            <Typography role="status">承認済みの勤務：{formatVerifiedSeconds(view.workedSeconds)}</Typography>
            <Typography>{view.breakSeconds === null ? '承認済みの記録に休憩区間は登録されていません。'
              : `記録された休憩：${formatVerifiedSeconds(view.breakSeconds)}`}</Typography>
            <Stack component="ol" spacing={1} sx={{ mt: 0, mb: 0, pl: 3 }}>
              {view.intervals.map(({ kind, startSecond, endSecond }) =>
                <Typography component="li" key={startSecond}>
                  {kind === 'work' ? '勤務' : '休憩'}：{formatVisitClock(startSecond)}〜{formatVisitClock(endSecond)}
                </Typography>)}
            </Stack>
          </> : <Alert severity={view.state === 'nonwork' || view.state === 'future' ? 'info' : 'warning'}>{otherText[view.state]}</Alert>}
          <Typography variant="body2" color="text.secondary">
            記録にない時間は推測しません。休憩の適否、月次の確定や給与は判定しません。
          </Typography>
          {view.state === 'unavailable' && <>
            <Typography variant="body2">
              読み直しても確認できない場合は、同じ日の実働に戻り、現在の承認状況を確認してください。
            </Typography>
            <AppButton href={`/app/attendance-v2/me/approved-intervals?month=${month}&date=${date}`}
              sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: { xs: 44, sm: 40 } }}>
              この日の勤務・休憩を読み直す
            </AppButton>
          </>}
          {view.state === 'approved' && canCorrect && <AppButton
            href={`/app/attendance-v2/me/manual/${date}/revision`}
            sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: { xs: 44, sm: 40 } }}>
            この日の勤務を訂正する
          </AppButton>}
          <AppButton href={actuals} variant="outlined" sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: { xs: 44, sm: 40 } }}>
            同じ日の実働に戻る
          </AppButton>
        </Stack>
      </PageSection>
    </PageBody>
  </PageLayout>;
}
