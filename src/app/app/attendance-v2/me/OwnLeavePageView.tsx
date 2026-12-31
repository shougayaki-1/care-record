import 'server-only';
import { AppButton } from '@/components/ui';
import { PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui/Layout';
import { Stack, Typography } from '@/components/ui/mui';
import type { SelfAttendancePageResult } from './readSelfAttendancePage';
import type { SelfAttendanceMonth } from './selfAttendanceMonth';
import { OwnLeaveApplications, OwnLeaveDashboardReturn, OwnLeaveNavigation } from './OwnLeaveApplications';

type VisiblePage = Extract<SelfAttendancePageResult, { state: 'visible' }>;
type Application = Extract<VisiblePage['view'], { state: 'ready' }>['applications'][number];
type LeaveRow = Readonly<{
  key: number;
  status: Application['status'];
  submittedAt: string;
  responseDueAt?: string | null;
  attendanceEffect?: 'pending' | 'unconfirmed';
}>;
export type OwnLeaveView = Readonly<{ state: 'failed' }> | Readonly<{
  state: 'ready'; snapshotAt: string; rows: readonly LeaveRow[];
}>;

/** Only the already re-authorized, complete self-month snapshot can reach this projection. */
export function projectOwnLeaveView(view: VisiblePage['view']): OwnLeaveView {
  if (view.state !== 'ready') return { state: 'failed' };
  const rows = view.applications.filter(application => application.kind === 'leave').map((application, index): LeaveRow => ({
    key: index,
    status: application.status,
    submittedAt: application.submittedAt,
    ...(application.status === 'returned' ? { responseDueAt: application.responseDueAt } : {}),
    ...(application.status === 'approved' && application.attendanceEffect ? {
      attendanceEffect: application.attendanceEffect.state === 'pending' ? 'pending' : 'unconfirmed',
    } : {}),
  }));
  return { state: 'ready', snapshotAt: view.snapshotAt, rows };
}

export function OwnLeavePageView({ month, view }: { month: SelfAttendanceMonth; view: OwnLeaveView }) {
  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="自分の休暇申請" description="本人の対象月の申請状況を確認する読み取り専用画面です。" />
        <Stack spacing={2}>
          <OwnLeaveDashboardReturn month={month} ready={view.state === 'ready'} />
          <OwnLeaveNavigation month={month} />
          <SectionCard component="section" aria-labelledby="own-leave-balance">
            <Typography component="h2" variant="h6" id="own-leave-balance">休暇の残数・取得期限</Typography>
            <AppButton variant="outlined" href="/app/attendance-v2/me/leave">休暇の申請・残数</AppButton>
            <Typography variant="body2" color="text.secondary">
              最新の残数や失効日、申請の結果は休暇台帳で確認できます。下の月別一覧は取得時点の記録です。
            </Typography>
          </SectionCard>
          <SectionCard component="section" aria-labelledby="own-leave-applications">
            <Stack spacing={1.5}>
              <Typography component="h2" variant="h6" id="own-leave-applications">対象月の休暇申請</Typography>
              {view.state !== 'ready' ? <>
                <Typography role="status">休暇申請の状況を確認できませんでした。件数・期限は表示していません。</Typography>
              </> : (
                <OwnLeaveApplications key={month.month + ':' + view.snapshotAt} view={view} />
              )}
            </Stack>
          </SectionCard>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
