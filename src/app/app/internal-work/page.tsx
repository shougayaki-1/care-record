'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { useCallback, useState } from 'react';
import {
  Alert, Box, Chip, Divider, Stack, TextField, Typography,
  MenuItem,
} from '@/components/ui/mui';
import WorkHistoryIcon from '@mui/icons-material/WorkHistory';
import AddIcon from '@mui/icons-material/Add';
import { AppButton, FormPageSkeleton, InnerPageHeader, MonthField, PageBody, PageLayout, PageSection, PageToolbar } from '@/components/ui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import {
  getInternalWorkPageData,
  type InternalWorkRecord,
  type InternalWorkStaffOption,
} from '@/app/actions/internalWork';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import InternalWorkDialog from '@/components/internal-work/InternalWorkDialog';
import dynamic from 'next/dynamic';
import { normalizePermissions, type RecordScope } from '@/utils/permissions';

const InternalHistoryReview = dynamic(() => import('@/features/attendance/work/InternalReviewForm').then(m => m.InternalHistoryReview));
const ProxyReturns = dynamic(() => import('./ProxyReturns'));

const EMPTY_PAGE: { viewScope: RecordScope; records: InternalWorkRecord[]; staffOptions: InternalWorkStaffOption[] } = {
  viewScope: 'none', records: [], staffOptions: [],
};

const jstDate = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric',
});
const jstStartTime = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', hourCycle: 'h23', hour: 'numeric', minute: '2-digit', second: '2-digit',
});
const jstEndTime = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
});

function parseStoredInstant(value: string | null | undefined): Date | null {
  // Without the stored UTC offset, Date would silently use the device's time zone.
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function formatInternalWorkRange(startAt: string, endAt: string): string {
  const start = parseStoredInstant(startAt);
  const end = parseStoredInstant(endAt);
  const startDay = start ? jstDate.format(start) : null;
  const endDay = end ? jstDate.format(end) : null;
  const startLabel = start ? `${startDay} ${jstStartTime.format(start)}` : '—';
  const endLabel = end ? `${startDay === endDay ? '' : `${endDay} `}${jstEndTime.format(end)}` : '—';
  return `${startLabel} 〜 ${endLabel}`;
}

function currentJstMonth(): string {
  const { year, month } = Object.fromEntries(jstDate.formatToParts(new Date()).map(
    ({ type, value }) => [type, value],
  ));
  return `${year}-${month.padStart(2, '0')}`;
}

function monthRange(month: string) {
  // Do calendar arithmetic in UTC, then interpret the month as Japanese business time.
  const jstOffsetMs = 9 * 60 * 60 * 1000;
  const monthStart = new Date(`${month}-01T00:00:00.000Z`);
  const nextMonthStart = new Date(monthStart);
  nextMonthStart.setUTCMonth(nextMonthStart.getUTCMonth() + 1);
  return {
    start: new Date(monthStart.getTime() - jstOffsetMs).toISOString(),
    // Preserve the read action's existing inclusive millisecond boundary.
    end: new Date(nextMonthStart.getTime() - jstOffsetMs - 1).toISOString(),
  };
}

function statusChip(status: InternalWorkRecord['status']) {
  if (status === 'approved') return <Chip label="承認済" color="success" size="small" />;
  if (status === 'remanded') return <Chip label="差戻し" color="error" size="small" />;
  return <Chip label="未承認" color="warning" size="small" />;
}

export default function InternalWorkPage() {
  const { currentOrg, loading: wsLoading } = useWorkspace();
  const { showToast } = useToast();
  const [targetMonth, setTargetMonth] = useState(() => {
    const month = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('month');
    return month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : currentJstMonth();
  });
  const [selectedStaffId, setSelectedStaffId] = useState('all');
  const [openDialog, setOpenDialog] = useState(false);
  const internalWorkPermissions = normalizePermissions(currentOrg?.effectivePermissions).internalWork;
  const requestAll = internalWorkPermissions.view === 'all';
  const canCreateInternalWork = internalWorkPermissions.create !== 'none';

  const organizationId = currentOrg?.id;
  const load = useCallback(() => {
    const { start, end } = monthRange(targetMonth);
    return readActionResult(getInternalWorkPageData(organizationId!, start, end, requestAll && selectedStaffId !== 'all' ? selectedStaffId : null));
  }, [organizationId, targetMonth, requestAll, selectedStaffId]);
  const onError = useCallback((error: unknown) => { console.error(error); showToast('内勤実績の取得に失敗しました', 'error'); }, [showToast]);
  const { data: { viewScope, records, staffOptions }, loading, error: loadError, refresh } = useRecordQuery({
    organizationId: wsLoading ? undefined : organizationId,
    queryKey: `${targetMonth}/${internalWorkPermissions.view}/${internalWorkPermissions.create}/${selectedStaffId}`,
    load, empty: EMPTY_PAGE, onError,
  });
  const canViewHistory = internalWorkPermissions.view !== 'none' && viewScope !== 'none';
  const canViewAll = requestAll && viewScope === 'all';

  if (wsLoading || !currentOrg) return <FormPageSkeleton />;

  return (
    <PageLayout>
      <InnerPageHeader icon={<WorkHistoryIcon />} title="内勤を記録" />

      <PageBody maxWidth={760}>
        <Stack spacing={3}>
          <PageToolbar>
              <Alert severity="info" sx={{ flex: 1 }}>会議・研修・事務作業など、利用者に紐づかない勤務実績を登録します。</Alert>
              <AppButton startIcon={<AddIcon />} onClick={() => setOpenDialog(true)} disabled={!canCreateInternalWork || staffOptions.length === 0}>
                内勤を記録
              </AppButton>
          </PageToolbar>

          {!loading && !loadError && canCreateInternalWork && !staffOptions.length && (
            <Alert severity="warning">記録できるスタッフがいません。管理者にスタッフ名簿の登録とアカウントの紐付けを確認してください。</Alert>
          )}
          {internalWorkPermissions.create === 'all' && !requestAll && (
            <ProxyReturns key={currentOrg.id} organizationId={currentOrg.id}
              month={targetMonth} selectMonth={canViewHistory ? undefined : setTargetMonth} />
          )}
          <PageSection sx={{ py: 0 }}>
            {canViewHistory && (
              <Box sx={{ py: 2, bgcolor: 'background.default', borderBottom: '1px solid', borderColor: 'divider' }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={2}>
                  <Typography fontWeight="bold">{canViewAll ? '内勤履歴' : '自分の内勤履歴'}</Typography>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    {canViewAll && (
                      <TextField
                        select
                        size="small"
                        label="スタッフ"
                        value={selectedStaffId}
                        onChange={(e) => setSelectedStaffId(e.target.value)}
                        sx={{ minWidth: 180 }}
                      >
                        <MenuItem value="all">全員</MenuItem>
                        {staffOptions.map((staff) => (
                          <MenuItem key={staff.id} value={staff.id}>{staff.name}</MenuItem>
                        ))}
                      </TextField>
                    )}
                    <MonthField size="small" value={targetMonth} onChange={(e) => setTargetMonth(e.target.value)} />
                  </Stack>
                </Stack>
              </Box>
            )}
            <Stack divider={<Divider />}>
              {loading ? (
                <Box p={3} textAlign="center" color="text.secondary">読み込み中...</Box>
              ) : loadError != null ? (
                <Alert severity="error" action={needsActionRecovery(loadError) ? <RecoveryLogoutButton /> : <AppButton variant="text" intent="secondary" onClick={() => void refresh()}>再試行</AppButton>}>{getActionErrorMessage(loadError)}</Alert>
              ) : !canViewHistory ? (
                <Alert severity="info">内勤履歴の閲覧権限はありません。</Alert>
              ) : records.length === 0 ? (
                <Box p={3} textAlign="center" color="text.secondary">この月の内勤実績はありません</Box>
              ) : records.map((record) => (
                <Box key={record.id} id={'internal-' + record.id} sx={{ p: 2 }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                    <Box minWidth={0}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                        <Typography fontWeight="bold" sx={{ overflowWrap: 'anywhere' }}>{record.title}</Typography>
                        {statusChip(record.status)}
                      </Stack>
                      <Typography variant="body2" color="text.secondary">
                        {formatInternalWorkRange(record.start_at, record.end_at)}
                      </Typography>
                      {canViewAll && (
                        <Typography variant="caption" color="text.secondary">
                          {record.staffs?.name ?? 'スタッフ未設定'}
                        </Typography>
                      )}
                    </Box>
                    <Typography fontWeight="bold">{Number(record.work_hours).toFixed(2)}h</Typography>
                  </Stack>
                  {record.review && <InternalHistoryReview key={record.review.pin} organizationId={currentOrg.id} review={record.review} />}
                </Box>
              ))}
            </Stack>
          </PageSection>
        </Stack>
      </PageBody>
      <InternalWorkDialog open={openDialog} organizationId={currentOrg.id} staffOptions={staffOptions} onClose={() => setOpenDialog(false)} />
    </PageLayout>
  );
}
