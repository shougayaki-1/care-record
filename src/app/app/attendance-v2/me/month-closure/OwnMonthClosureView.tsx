import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import type { SelfAttendanceMonth } from '../selfAttendanceMonth';
import { ClosureHistoryExample } from './ClosureHistoryPanel';
import type { OwnMonthClosureState } from './readOwnMonthClosure';

const content: Record<OwnMonthClosureState, { title: string; description: string }> = {
  'period-in-progress': { title: '対象月が終了する前です',
    description: '月が終わるまでは、実働の確認画面で日ごとの状態を確認できます。' },
  'not-confirmed': { title: '対象月の締めは確認できていません',
    description: '締めが確認できないことは、勤務がなかったという意味ではありません。' },
  unavailable: { title: '現在、締めの状態を確認できません',
    description: '再読み込みしても確認できない場合は、勤怠の担当者に確認してください。' },
  'retained-unverified': { title: '前回の締め記録はありますが、現在の内容は未確認です',
    description: '現在の承認済み実働と前回の締めの照合ができていません。確定として扱わず、勤怠の担当者に確認してください。' },
  reopened: { title: '再締めを待っています',
    description: '対象月の締めは解除されています。前回の締め記録は残っていますが、今の確定版ではありません。' },
  current: { title: '現在の勤怠の締めを確認できました',
    description: '対象月の承認済み実働と確認済みの非勤務日を締め記録と照合しました。' },
};

const path = '/app/attendance-v2/me/month-closure';
type AdjacentMonths = Pick<SelfAttendanceMonth, 'previousMonth' | 'nextMonth'>;
export function OwnMonthClosureView({ month, label, state, adjacent, canReturnToDashboard }: {
  month: string; label: string; state: OwnMonthClosureState; adjacent: AdjacentMonths; canReturnToDashboard: boolean;
}) {
  const message = content[state];
  const severity = state === 'current' ? 'success' : state === 'period-in-progress' || state === 'not-confirmed' ? 'info' : 'warning';
  return <PageLayout>
    <PageBody maxWidth={760}>
      <PageHeader title="自分の月締めの状態" description="選んだ月について、勤怠の締め記録を確認します。" />
      <PageSection component="section">
        <Stack spacing={2}>
          <Stack component="nav" aria-label="月締めの対象月" direction="row"
            alignItems="center" spacing={1} justifyContent="space-between" useFlexGap flexWrap="wrap">
            {adjacent.previousMonth && <AppButton href={path + '?month=' + adjacent.previousMonth}
              variant="text" intent="secondary" sx={{ minHeight: 44 }}>前の月</AppButton>}
            <Typography component="h2" variant="subtitle1">対象月：{label}</Typography>
            {adjacent.nextMonth && adjacent.nextMonth <= '9999-11' && <AppButton href={path + '?month=' + adjacent.nextMonth}
              variant="text" intent="secondary" sx={{ minHeight: 44 }}>次の月</AppButton>}
          </Stack>
          <Alert severity={severity}>
            <Typography component="h3" variant="subtitle2">{message.title}</Typography>
            <Typography variant="body2">{message.description}</Typography>
          </Alert>
          {(state === 'reopened' || state === 'retained-unverified') && (
            <Typography variant="body2">実働の表示と前回の締めは別です。以前の締めの版番号・日別内訳・実働との差は、この画面では取得していません。</Typography>
          )}
          <Typography variant="body2" color="text.secondary">ここで表示するのは勤怠の状態です。給与や請求の確定を示しません。</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <AppButton href={`/app/attendance-v2/me/month-closure?month=${month}`} sx={{ minHeight: { xs: 44, sm: 40 } }}>
              再読み込み
            </AppButton>
            <AppButton href={`/app/attendance-v2/me/actuals?month=${month}`} variant="outlined" sx={{ minHeight: { xs: 44, sm: 40 } }}>
              同じ月の実働を開く
            </AppButton>
          </Stack>
          {canReturnToDashboard && <AppButton href={'/app/attendance-v2/me?month=' + month} variant="text" intent="secondary"
            sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>同じ月のマイ勤怠へ戻る</AppButton>}
          <ClosureHistoryExample key={month} />
        </Stack>
      </PageSection>
    </PageBody>
  </PageLayout>;
}
