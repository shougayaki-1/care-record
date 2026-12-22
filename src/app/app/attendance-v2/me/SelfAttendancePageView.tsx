import { AppButton } from '@/components/ui/AppButton';
import { PageBody, PageHeader, PageLayout } from '@/components/ui/Layout';
import { Stack, Typography } from '@/components/ui/mui';
import { SelfAttendanceDashboard } from '@/features/attendance-v2/self-service/SelfAttendanceDashboard';
import type { SelfAttendancePageResult } from './readSelfAttendancePage';

const pathname = '/app/attendance-v2/me';

export function SelfAttendancePageView({ page }: {
  page: Extract<SelfAttendancePageResult, { state: 'visible' }>;
}) {
  const { previousMonth, nextMonth, label, month } = page.month;
  return (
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
          </Stack>
          {page.view.state === 'ready' && page.view.requiredApprovalsUnverified && (
            <Typography role="status" color="text.secondary">
              必要な承認がすべて完了したことを確認できないため、実働と時間外の表示を保留しています。
            </Typography>
          )}
          <SelfAttendanceDashboard view={page.view} />
          {page.view.state === 'failed' && (
            <Stack direction="row">
              <AppButton variant="outlined" href={`${pathname}?month=${month}`}>この月を再読み込み</AppButton>
            </Stack>
          )}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
