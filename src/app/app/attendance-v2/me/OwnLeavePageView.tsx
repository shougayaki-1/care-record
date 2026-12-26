import 'server-only';
import { AppButton } from '@/components/ui/AppButton';
import { PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import type { SelfAttendancePageResult } from './readSelfAttendancePage';
import type { SelfAttendanceMonth } from './selfAttendanceMonth';
import { SelfAttendanceFreshReadForm } from './SelfAttendanceFreshReadForm';

type VisiblePage = Extract<SelfAttendancePageResult, { state: 'visible' }>;
type Application = Extract<VisiblePage['view'], { state: 'ready' }>['applications'][number];
type LeaveRow = Readonly<{
  key: number;
  status: Application['status'];
  submittedAt: string;
  responseDueAt?: string | null;
  attendanceNote?: string;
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
      attendanceNote: application.attendanceEffect.state === 'pending'
        ? '勤怠への反映待ち' : '表示中の勤怠への反映は未確認',
    } : {}),
  }));
  return { state: 'ready', snapshotAt: view.snapshotAt, rows };
}

const root = '/app/attendance-v2/me';
const leavePath = (month?: string) => month ? `${root}?view=leave&month=${month}` : `${root}?view=leave`;
const labels = { pending: '確認待ち', returned: '差戻し・要対応', approved: '承認済み', rejected: '不承認' } as const;
const formatter = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' });
function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{formatter.format(new Date(value))}</time>;
}

export function OwnLeavePageView({ month, view }: { month: SelfAttendanceMonth; view: OwnLeaveView }) {
  const { previousMonth, nextMonth, label } = month;
  const rows = view.state === 'ready' ? view.rows : null;
  const returned = rows?.filter(row => row.status === 'returned') ?? [];
  const ordered = rows ? [
    ...returned.sort((a, b) => {
      if (!a.responseDueAt) return b.responseDueAt ? 1 : 0;
      if (!b.responseDueAt) return -1;
      return Date.parse(a.responseDueAt) - Date.parse(b.responseDueAt);
    }),
    ...rows.filter(row => row.status !== 'returned'),
  ] : [];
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
              </> : <>
                <Typography variant="body2" color="text.secondary">取得日時：<Timestamp value={view.snapshotAt} />（日本時間）</Typography>
                <Stack component="ul" direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ pl: 3, my: 0 }} aria-label="対象月の休暇申請件数">
                  {(Object.keys(labels) as Array<keyof typeof labels>).map(status => (
                    <Typography component="li" key={status}>{labels[status]} {view.rows.filter(row => row.status === status).length}件</Typography>
                  ))}
                </Stack>
                {view.rows.length === 0 ? <Typography>対象月の確認済み一覧に休暇申請はありません。</Typography> : <>
                  {returned.length > 0 && <Typography variant="body2" color="text.secondary">
                    差戻しは対応期限の早い順です。対応期限は申請手続きの期限であり、休暇を取得できる最終日ではありません。
                    {returned.some(row => row.responseDueAt === null) && '未設定の期限は担当者に確認してください。'}
                  </Typography>}
                  <Stack component="ul" spacing={2} sx={{ pl: 3, my: 0 }}>
                    {ordered.map(row => <Box component="li" key={row.key} sx={{ overflowWrap: 'anywhere' }}>
                      <Typography>{labels[row.status]}</Typography>
                      <Typography variant="body2">申請日時：<Timestamp value={row.submittedAt} /></Typography>
                      {row.status === 'returned' && <Typography variant="body2">申請対応期限：{row.responseDueAt ? <Timestamp value={row.responseDueAt} /> : '未設定'}</Typography>}
                      {row.attendanceNote && <Typography variant="body2">{row.attendanceNote}</Typography>}
                    </Box>)}
                  </Stack>
                </>}
              </>}
            </Stack>
          </SectionCard>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
