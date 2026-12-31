import { AppButton } from '@/components/ui/AppButton';
import { AppTextField } from '@/components/ui/Fields';
import { PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { ApplicationFilterProvider } from '@/features/attendance-v2/self-service/SelfApplicationList';
import { ReturnedApplicationSummary, SelfAttendanceDashboard } from '@/features/attendance-v2/self-service/SelfAttendanceDashboard';
import { ownDayLinks, summarizeOwnLeave } from './ownMonthPresentation';
import { ownShiftStartDayLink } from './ownShiftDayNavigation';
import { resolveSelfAttendanceSourceDay } from './selfAttendanceMonth';
import type { SelfAttendancePageResult } from './readSelfAttendancePage';
import { SelfAttendanceFreshReadForm } from './SelfAttendanceFreshReadForm';

const pathname = '/app/attendance-v2/me';

export function SelfAttendancePageView({ page, refreshSourceDate }: {
  page: Extract<SelfAttendancePageResult, { state: 'visible' }>;
  refreshSourceDate?: string | null;
}) {
  const { previousMonth, nextMonth, label, month } = page.month;
  const leave = page.view.state === 'ready' ? summarizeOwnLeave(page.view.applications, page.view.snapshotAt) : null;
  const leaveHref = `${pathname}?view=leave&month=${month}`;
  const actualsDate = page.verifiedMonthEntry === true && page.sourceDay && page.sourceDay.state !== 'choose'
    ? resolveSelfAttendanceSourceDay(page.sourceDay.workDate, page.month.period) : null;
  return (
    <ApplicationFilterProvider key={month + '/' + (page.view.state === 'ready' ? page.view.snapshotAt : page.view.state)}>
    <PageLayout>
      <PageBody>
        <PageHeader title="マイ勤怠" description="自分の勤務予定と申請状況を確認できます。" />
        <Stack spacing={3}>
          <Stack component="nav" aria-label="マイ勤怠の対象月" direction="row" spacing={1} useFlexGap
            sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            {previousMonth && <AppButton variant="text" href={`${pathname}?month=${previousMonth}`}>前の月</AppButton>}
            <Typography component="span" variant="subtitle1">{label}</Typography>
            {nextMonth && <AppButton variant="text" href={`${pathname}?month=${nextMonth}`}>次の月</AppButton>}
            <AppButton variant="text" href={pathname}>今月</AppButton>
            <AppButton variant="outlined" href={`${pathname}/leave`}>休暇の申請・残数</AppButton>
            <AppButton variant="text" href={`${pathname}/connector`}>外部連携の確認</AppButton>
            <SelfAttendanceFreshReadForm page="dashboard" month={page.month}
              selectedDate={page.sourceDay && page.sourceDay.state !== 'choose' ? page.sourceDay.workDate : refreshSourceDate} />
          </Stack>
          <ReturnedApplicationSummary view={page.view} />
          {page.verifiedMonthEntry === true && (
            <SectionCard component="section" aria-labelledby="my-attendance-month-entries">
              <Stack spacing={1.5}>
                <Typography component="h2" variant="h6" id="my-attendance-month-entries">この月の確認</Typography>
                <Typography variant="body2" color="text.secondary">
                  {label}の確認画面を開きます。予定、休日暦、実働、月締めは別々の記録です。
                  確認できていない内容を確定済みとはみなしません。
                </Typography>
                <Stack component="nav" aria-label="この月の本人確認" direction={{ xs: 'column', sm: 'row' }}
                  spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {[
                    ['actuals', '確認済み実働'], ['confirmed-schedule', '確定済み勤務予定'],
                    ['holiday-calendar', '個人の休日暦'], ['month-closure', '月締めの状態'],
                  ].map(([route, text]) => (
                    <AppButton key={route} variant="outlined" href={`${pathname}/${route}?month=${month}`} sx={{ minHeight: 44 }}>
                      {text}を開く
                    </AppButton>
                  ))}
                </Stack>
              </Stack>
            </SectionCard>
          )}
          {page.view.state === 'ready' && page.view.requiredApprovalsUnverified && (
            <Typography role="status" color="text.secondary">
              必要な承認がすべて完了したことを確認できないため、実働と時間外の表示を保留しています。
            </Typography>
          )}
          {page.view.state === 'ready' && page.sourceDay && (
            <SectionCard component="section" aria-labelledby="my-attendance-source-title">
              <Stack spacing={1.5}>
                <Typography component="h2" variant="h6" id="my-attendance-source-title" tabIndex={-1} sx={{ scrollMarginTop: 12 }}>勤務の出典</Typography>
                <Typography color="text.secondary">対象月の勤務日を1日選んで、その日の出典の確認状況を表示します。日をまたぐ予定は、出典を確認する日が開始日とは異なることがあります。</Typography>
                <Stack component="form" action={pathname} method="get" direction={{ xs: 'column', sm: 'row' }}
                  spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
                  <input type="hidden" name="month" value={month} />
                  <AppTextField type="date" label="勤務日（日本時間）" name="sourceDate" size="small" required
                    defaultValue={page.sourceDay.state === 'choose' ? '' : page.sourceDay.workDate}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: {
                      min: page.month.period.startDate,
                      max: page.month.period.endDate === '9999-12-31' ? '9999-12-30' : page.month.period.endDate,
                    } }} />
                  <AppButton type="submit" variant="outlined">出典の確認状況を表示</AppButton>
                </Stack>
                {page.sourceDay.state !== 'choose' && (
                  <Typography role="status" color="text.secondary">
                    <time dateTime={page.sourceDay.workDate}>{page.sourceDay.workDate}</time>：
                    {page.sourceDay.state === 'unconfirmed-approvals'
                      ? 'すべての勤務について必要な承認を確認できないため、この日の実働は表示していません。'
                      : page.sourceDay.state === 'manual-ready' ? 'この日は手入力で初回提出できます。'
                        : page.sourceDay.state === 'manual-submitted' ? 'この日の初回提出は記録済みです。実働の承認結果ではありません。'
                          : '勤務の出典をまだ確認できません。事業所の勤怠担当者へご確認ください。'}
                  </Typography>
                )}
                {(page.sourceDay.state === 'manual-ready' || page.sourceDay.state === 'manual-submitted') && (
                  <Box>
                    <AppButton variant="outlined" href={`${pathname}/manual/${page.sourceDay.workDate}`}>
                      {page.sourceDay.state === 'manual-ready' ? 'この日の勤務を手入力' : 'この日の提出状況を確認'}
                    </AppButton>
                  </Box>
                )}
                {actualsDate && (
                  <Stack component="nav" aria-label="選択した日の予定と実働" direction={{ xs: 'column', sm: 'row' }}
                    spacing={1} useFlexGap flexWrap="wrap">
                    <AppButton intent="secondary" variant="outlined" href={ownDayLinks(actualsDate).actual} sx={{ minHeight: 44 }}>
                      {actualsDate} の実働を確認
                    </AppButton>
                    <AppButton intent="secondary" variant="outlined" href={ownDayLinks(actualsDate).confirmed} sx={{ minHeight: 44 }}>
                      {actualsDate} の確定予定・版を確認
                    </AppButton>
                    <AppButton intent="secondary" variant="outlined" href={`/app/attendance-v2/current-schedule?month=${month}&date=${actualsDate}`} sx={{ minHeight: 44 }}>
                      {actualsDate} の現在の勤務予定を確認
                    </AppButton>
                  </Stack>
                )}
              </Stack>
            </SectionCard>
          )}
          {leave && (
            <SectionCard component="section" aria-labelledby="my-leave-title">
              <Stack spacing={1}>
                <Typography component="h2" variant="h6" id="my-leave-title" tabIndex={-1} sx={{ scrollMarginTop: 12 }}>
                  この月の休暇申請
                </Typography>
                <Typography variant="body2">{leave.total === 0 ? 'この月の確認済み一覧に休暇申請はありません。' :
                  `申請${leave.total}件のうち、確認待ち${leave.pending}件・差戻し${leave.returned}件`}</Typography>
                <Stack component="nav" aria-label="休暇申請の確認先" direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap">
                  <AppButton variant="outlined" intent="secondary" href={leaveHref} sx={{ minHeight: 44 }}>休暇申請の確認</AppButton>
                  {leave.returned > 0 && <AppButton variant="text" intent="secondary" href={leaveHref + '#leave-returned'} sx={{ minHeight: 44 }}>
                    差戻しの休暇申請を確認
                  </AppButton>}
                  {leave.overdue > 0 && <AppButton variant="text" intent="secondary" href={leaveHref + '#leave-overdue'} sx={{ minHeight: 44 }}>
                    取得時点で対応期限を過ぎた{leave.overdue}件を確認
                  </AppButton>}
                </Stack>
              </Stack>
            </SectionCard>
          )}
          <SelfAttendanceDashboard view={page.view} shiftStartDayLink={page.verifiedMonthEntry === true && page.sourceDay
            ? (startAt) => ownShiftStartDayLink(startAt, page.month) : undefined} />
        </Stack>
      </PageBody>
    </PageLayout>
    </ApplicationFilterProvider>
  );
}
