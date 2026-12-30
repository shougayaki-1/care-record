import { useId } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { ApplicationJump, SelfApplicationList } from './SelfApplicationList';

import { Alert, Box, Card, CardContent, Stack, Typography } from '@/components/ui/mui';

type ConfirmedAttendance = Readonly<{
  state: 'current';
  revision: string;
  workedSeconds: number | null;
  overtimeSeconds: number | null;
}>;

type Attendance = ConfirmedAttendance | Readonly<{ state: 'updating' | 'unavailable' }>;

type PlannedShift = Readonly<{
  key: string;
  startAt: string;
  endAt: string;
  state: 'scheduled' | 'changed' | 'cancelled';
}>;

type AttendanceEffect = Readonly<{ state: 'pending' }> | Readonly<{ state: 'included'; revision: string }>;

type StaffApplication = Readonly<{
  key: string;
  kind: 'correction' | 'leave' | 'expense';
  submittedAt: string;
}> & (
  | Readonly<{ status: 'pending' | 'rejected' }>
  | Readonly<{ status: 'returned'; responseDueAt: string | null }>
  | Readonly<{ status: 'approved'; attendanceEffect?: AttendanceEffect }>
);

// Only an authenticated server adapter may construct a ready model for the current worker.
// This presentation component performs no authentication, loading or feature activation.
export type SelfAttendanceView =
  | Readonly<{ state: 'loading' | 'unavailable' | 'failed' }>
  | Readonly<{
    state: 'ready';
    period: Readonly<{ startDate: string; endDate: string }>;
    snapshotAt: string;
    attendance: Attendance;
    upcoming: readonly PlannedShift[];
    applications: readonly StaffApplication[];
  }>;

const timestampFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short',
});

const shiftStatus = { scheduled: '予定', changed: '変更あり', cancelled: '取消済み' } as const;
const applicationName = { correction: '勤怠訂正', leave: '休暇', expense: '経費' } as const;
const applicationStatus = {
  pending: '確認待ち', returned: '差戻し・要対応', approved: '承認済み', rejected: '不承認',
} as const;

function jstTimestamp(iso: string): string | null {
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(iso)) return null;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? timestampFormat.format(time) : null;
}

function Timestamp({ iso }: { iso: string }) {
  const label = jstTimestamp(iso);
  return label ? <time dateTime={iso}>{label}</time> : <>未確認</>;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isSafeInteger(seconds) || seconds < 0) return '未確認';
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return `${hours}時間${mins}分${rest > 0 ? `${rest}秒` : ''}`;
}

function applicationSync(application: StaffApplication, attendance: Attendance): string | null {
  if (application.status !== 'approved' || application.kind === 'expense' || !application.attendanceEffect) return null;
  if (application.attendanceEffect.state === 'pending') return '勤怠への反映待ち';
  if (attendance.state !== 'current' || !attendance.revision.trim() || attendance.revision !== application.attendanceEffect.revision) {
    return '表示中の勤怠への反映は未確認';
  }
  return '表示中の勤怠に反映済み';
}

const applicationHeading = 'self-attendance-applications';

export function ReturnedApplicationSummary({ view }: { view: SelfAttendanceView }) {
  if (view.state !== 'ready') return null;
  const returned = view.applications.filter(application => application.status === 'returned');
  if (!returned.length) return null;
  const deadlines = returned.map(application => application.responseDueAt)
    .filter((value): value is string => value !== null)
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  const unset = returned.length - deadlines.length;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
      <ApplicationJump target={applicationHeading} count={returned.length} />
      <Box>
        {deadlines.length > 0 && <Typography variant="body2">
          最も早い対応期限（日本時間）：<Timestamp iso={deadlines[0]} />
        </Typography>}
        {unset > 0 && <Typography variant="body2">期限未設定の差戻しが{unset}件あります。</Typography>}
      </Box>
    </Stack>
  );
}

export function SelfAttendanceDashboard({ view, shiftStartDayLink }: {
  view: SelfAttendanceView;
  shiftStartDayLink?: (startAt: string) => { day: string; href: string } | null;
}) {
  const id = useId();
  return (
    <Stack component="section" aria-labelledby={`${id}-title`} spacing={2}>
      <Typography component="h2" variant="h5" id={`${id}-title`}>自分の勤怠・申請</Typography>
      {view.state === 'loading' && <Typography role="status">勤怠・申請を読み込んでいます。</Typography>}
      {view.state === 'unavailable' && <Typography role="status">勤怠・申請は表示できません。</Typography>}
      {view.state === 'failed' && <Alert severity="error">勤怠・申請を読み込めませんでした。</Alert>}
      {view.state === 'ready' && (
        <>
          <Typography variant="body2" color="text.secondary">
            対象期間：<time dateTime={view.period.startDate}>{view.period.startDate}</time>
            {' ～ '}<time dateTime={view.period.endDate}>{view.period.endDate}</time>
            {' ／ 取得日時：'}<Timestamp iso={view.snapshotAt} />（日本時間）
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
            <Card component="section" aria-labelledby={`${id}-actual`} variant="outlined">
              <CardContent>
                <Typography component="h3" variant="h6" id={`${id}-actual`}>確認済みの勤怠</Typography>
                {view.attendance.state === 'current' ? (
                  <Box component="dl" sx={{ my: 1 }}>
                    <Typography component="dt" variant="body2">実働</Typography>
                    <Typography component="dd" sx={{ m: 0, mb: 1 }}>{formatDuration(view.attendance.workedSeconds)}</Typography>
                    <Typography component="dt" variant="body2">時間外</Typography>
                    <Typography component="dd" sx={{ m: 0 }}>{formatDuration(view.attendance.overtimeSeconds)}</Typography>
                  </Box>
                ) : (
                  <Typography role="status">
                    {view.attendance.state === 'updating' ? '変更を反映中です。確認済みの集計はまだ表示できません。' : '確認済みの勤怠は表示できません。'}
                  </Typography>
                )}
              </CardContent>
            </Card>
            <Card component="section" aria-labelledby={`${id}-shifts`} variant="outlined">
              <CardContent>
                <Typography component="h3" variant="h6" id={`${id}-shifts`}>勤務予定・変更</Typography>
                {view.upcoming.length ? (
                  <Stack component="ul" spacing={1} sx={{ my: 1, pl: 3 }}>
                    {view.upcoming.map(shift => {
                      const link = shiftStartDayLink?.(shift.startAt);
                      return <Box component="li" key={shift.key} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        <Typography><Timestamp iso={shift.startAt} />{' ～ '}<Timestamp iso={shift.endAt} />{' ／ '}{shiftStatus[shift.state]}</Typography>
                        {link && <AppButton variant="text" intent="secondary" href={link.href}
                          aria-label={`${link.day}（予定の開始日）の勤務の出典を確認`} sx={{ minHeight: 44 }}>
                          開始日の勤務の出典を確認
                        </AppButton>}
                      </Box>;
                    })}
                  </Stack>
                ) : <Typography>表示する勤務予定・変更はありません。</Typography>}
              </CardContent>
            </Card>
          </Box>
          <Card component="section" aria-labelledby={applicationHeading} variant="outlined">
            <CardContent>
              <Typography component="h3" variant="h6" id={applicationHeading} tabIndex={-1} sx={{ scrollMarginTop: 12 }}>申請状況・対応期限</Typography>
              {view.applications.length ? (
                <SelfApplicationList key={view.period.startDate + '/' + view.snapshotAt}
                  rows={view.applications.map(application => {
                    const sync = applicationSync(application, view.attendance);
                    const followUp = application.status === 'returned'
                      ? { leave: application.kind === 'leave', dueAt: application.responseDueAt } : undefined;
                    return { followUp, item: (
                      <Box component="li" key={application.key} sx={{ overflowWrap: 'anywhere' }}>
                        <Typography>{applicationName[application.kind]}：{applicationStatus[application.status]}</Typography>
                        <Typography variant="body2">申請日時：<Timestamp iso={application.submittedAt} /></Typography>
                        {application.status === 'returned' && (
                          <Typography variant="body2">
                            対応期限：{application.responseDueAt ? <Timestamp iso={application.responseDueAt} /> : '未設定'}
                          </Typography>
                        )}
                        {sync && <Typography variant="body2">{sync}</Typography>}
                      </Box>
                    ) };
                  })} />
              ) : <Typography>表示する申請はありません。</Typography>}
            </CardContent>
          </Card>
          <Box component="section" aria-labelledby={`${id}-payroll`}>
            <Typography component="h3" variant="h6" id={`${id}-payroll`}>給与見込み・確定給与</Typography>
            <Typography variant="body2" color="text.secondary">勤怠とは別に管理します。この画面に給与額は表示しません。</Typography>
          </Box>
        </>
      )}
    </Stack>
  );
}
