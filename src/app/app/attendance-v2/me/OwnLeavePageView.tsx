import 'server-only';
import { AppButton } from '@/components/ui/AppButton';
import { PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui/Layout';
import { Stack, Typography } from '@/components/ui/mui';
import type { SelfAttendancePageResult } from './readSelfAttendancePage';
import type { SelfAttendanceMonth } from './selfAttendanceMonth';
import { OwnLeaveApplications } from './OwnLeaveApplications';
import { SelfAttendanceFreshReadForm } from './SelfAttendanceFreshReadForm';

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

const root = '/app/attendance-v2/me';
const leavePath = (month?: string) => month ? `${root}?view=leave&month=${month}` : `${root}?view=leave`;
export function OwnLeavePageView({ month, view }: { month: SelfAttendanceMonth; view: OwnLeaveView }) {
  const { previousMonth, nextMonth, label } = month;
  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="自分の休暇申請" description="本人の対象月の申請状況を確認する読み取り専用画面です。" />
        <Stack spacing={2}>
          <AppButton variant="text" href={`${root}?month=${month.month}`} sx={{ alignSelf: 'flex-start' }}>マイ勤怠へ戻る</AppButton>
          <Stack component="nav" aria-label="休暇申請の対象月" direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            {previousMonth && <AppButton variant="text" href={leavePath(previousMonth)}>前の月</AppButton>}
            <Typography component="span" variant="subtitle1">{label}</Typography>
            {nextMonth && <AppButton variant="text" href={leavePath(nextMonth)}>次の月</AppButton>}
            <AppButton variant="text" href={leavePath()}>今月</AppButton>
            <SelfAttendanceFreshReadForm page="leave" month={month} />
          </Stack>
          <SectionCard component="section" aria-labelledby="own-leave-balance">
            <Typography component="h2" variant="h6" id="own-leave-balance">休暇の残数・取得期限</Typography>
            <Typography>未確認（台帳未接続）</Typography>
            <Typography variant="body2" color="text.secondary">
              付与量・繰越・消化・失効日・取得義務はこの読取元では確認できません。申請の承認は残数の消化や給与への反映を証明するものではありません。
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
