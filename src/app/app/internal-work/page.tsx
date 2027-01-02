'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { Suspense, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { payrollLocation } from '@/features/attendance/payroll/location';
import { validMonth } from '@/features/attendance/payroll/presentation';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';
import {
  Alert, Box, Divider, Stack, Typography,
} from '@/components/ui/mui';
import WorkHistoryIcon from '@mui/icons-material/WorkHistory';
import AddIcon from '@mui/icons-material/Add';
import { AppButton, FormPageSkeleton, InnerPageHeader, MonthField, PageBody, PageLayout, PageSection, PageToolbar, SelectField } from '@/components/ui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import {
  getInternalWorkPageData,
  type InternalWorkRecord,
  type InternalWorkStaffOption,
} from '@/app/actions/internalWork';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import InternalWorkDialog, { internalWorkTypes } from '@/components/internal-work/InternalWorkDialog';
import {ReceiptCoordinateView} from '@/features/attendance/work/ReceiptCoordinateView';
import type {ReceiptCoordinate} from '@/features/attendance/work/receiptCoordinate';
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

function InternalRecordDetails({ record, organizationId, original }: {
  record: InternalWorkRecord; organizationId: string; original: boolean;
}) {
  // Once opened, keep this record's editor mounted even while collapsed. A
  // review, resubmission or unknown outcome must not reset on ordinary closing.
  const [opened, setOpened] = useState(original);
  const content = <Stack spacing={1.5} sx={{ pt: 1 }}>
    <Typography variant="body2">種別　{internalWorkTypes.find(t => t.value === record.work_type)?.label ?? '—'}</Typography>
    {record.note && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{record.note}</Typography>}
    {record.review && <InternalHistoryReview organizationId={organizationId} review={record.review} />}
  </Stack>;
  if (original) return content;
  return <Box component="details" name="internal-record-details" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <Box component="summary" aria-label={record.title + 'の詳細'} sx={{ color: 'primary.main' }}>
      詳細・履歴
    </Box>
    {opened && content}
  </Box>;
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

const labels = { approved: '承認済み', pending: '承認待ち', remanded: '差戻し' };

function subscribeHash(changed: () => void) {
  window.addEventListener('hashchange', changed);
  window.addEventListener('popstate', changed);
  return () => {
    window.removeEventListener('hashchange', changed);
    window.removeEventListener('popstate', changed);
  };
}

export default function InternalWorkPage() {
  return <Suspense fallback={<FormPageSkeleton />}><InternalWorkLocation /></Suspense>;
}

function InternalWorkLocation() {
  const { currentOrg, userId, loading } = useWorkspace();
  const params = useSearchParams();
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => null);
  // The fragment is unavailable on the server. Never issue a broad list read
  // while resolving a link to one original, including the old fragment URLs.
  if (hash === null || loading || !currentOrg) return <FormPageSkeleton />;
  const from = params.get('fromWork');
  const source = params.has('fromWork') || hash.startsWith('#internal-');
  const mcpPrefill = !source && params.getAll('mcpPrefill').length===1 && params.get('mcpPrefill')==='1';
  const month = params.get('month');
  const returnHref = sourceReturnHref(params);
  const recordId = hash.startsWith('#internal-') ? hash.slice('#internal-'.length) : '';
  const sourceStaff = from === 'payroll' ? payrollLocation(params).row?.split('/')[0] : from === 'work' ? params.get('staff') : null;
  if (source && (!z.uuid().safeParse(recordId).success || !validMonth(month ?? undefined)
    || params.getAll('month').length !== 1 || (params.has('fromWork') && !returnHref))) {
    return <PageBody maxWidth="md">
      <Alert severity="warning">内勤原本の指定を確認してください。</Alert>
      {returnHref && <AppButton LinkComponent={Link} href={returnHref} variant="text">元の画面に戻る</AppButton>}
    </PageBody>;
  }
  return <InternalWorkHistory key={JSON.stringify([userId, currentOrg.id, month, recordId, sourceStaff, from,mcpPrefill])}
    initialMonth={month && validMonth(month) ? month : currentJstMonth()}
    mcpPrefill={mcpPrefill} recordId={recordId} sourceStaff={sourceStaff ?? null} from={from} returnHref={returnHref} />;
}

function InternalWorkHistory({ initialMonth, recordId, sourceStaff, from, returnHref, mcpPrefill }: {
  initialMonth: string; recordId: string; sourceStaff: string | null; from: string | null; returnHref: string | null; mcpPrefill:boolean;
}) {
  const { currentOrg, loading: wsLoading } = useWorkspace();
  const { showToast } = useToast();
  const [targetMonth, setTargetMonth] = useState(initialMonth);
  const selectMonth = (month: string) => { if (validMonth(month)) setTargetMonth(month); };
  const [selectedStaffId, setSelectedStaffId] = useState('all');
  const [openDialog, setOpenDialog] = useState(mcpPrefill);
  const [lastReceipt,setLastReceipt]=useState<ReceiptCoordinate|null>(null);
  const internalWorkPermissions = normalizePermissions(currentOrg?.effectivePermissions).internalWork;
  const requestAll = internalWorkPermissions.view === 'all';
  const canCreateInternalWork = internalWorkPermissions.create !== 'none';

  const organizationId = currentOrg?.id;
  const load = useCallback(() => {
    const { start, end } = monthRange(targetMonth);
    if (recordId) return readActionResult(getInternalWorkPageData(organizationId!, start, end, sourceStaff, {
      id: recordId, own: from === 'self' || from === 'personal',
    }));
    return readActionResult(getInternalWorkPageData(organizationId!, start, end, requestAll && selectedStaffId !== 'all' ? selectedStaffId : null));
  }, [organizationId, targetMonth, requestAll, selectedStaffId, recordId, sourceStaff, from]);
  const onError = useCallback(() => { showToast('内勤実績の取得に失敗しました', 'error'); }, [showToast]);
  const { data: { viewScope, records, staffOptions }, loading, error: loadError, refresh } = useRecordQuery({
    organizationId: wsLoading ? undefined : organizationId,
    queryKey: [targetMonth, internalWorkPermissions.view, internalWorkPermissions.create, selectedStaffId, recordId].join('/'),
    load, empty: EMPTY_PAGE, onError,
  });
  const canViewHistory = internalWorkPermissions.view !== 'none' && viewScope !== 'none';
  const canViewAll = requestAll && viewScope === 'all';
  const visible = recordId ? records.filter(r => r.id === recordId && r.organization_id === organizationId
    && (!sourceStaff || r.staff_id === sourceStaff)) : records;
  const selected = Boolean(recordId) && canViewHistory && visible.length === 1;
  useEffect(() => {
    if (selected) document.getElementById('internal-' + recordId)?.focus();
  }, [selected, recordId]);

  if (wsLoading || !currentOrg) return <FormPageSkeleton />;

  return (
    <PageLayout>
      <InnerPageHeader icon={<WorkHistoryIcon />} title={recordId ? '内勤原本' : '内勤記録'} titleComponent="h1"
        actions={!recordId && canCreateInternalWork ? <AppButton startIcon={<AddIcon />}
          onClick={() => setOpenDialog(true)} disabled={loading || !!loadError || staffOptions.length === 0}>新規記録</AppButton> : undefined} />
      <PageBody maxWidth={900}>
        {lastReceipt&&<ReceiptCoordinateView receipt={lastReceipt}/>}
        <Stack spacing={2} sx={{ minWidth: 0, '& summary': { cursor: 'pointer', minHeight: 44, py: 1 } }}>
          {recordId ? <PageToolbar>
            {returnHref && <AppButton LinkComponent={Link} href={returnHref} variant="outlined">
              {from === 'payroll' ? '給与管理へ戻る' : '元の勤務へ戻る'}
            </AppButton>}
            <AppButton LinkComponent={Link} href={'/app/internal-work?month=' + targetMonth} variant="text">内勤履歴へ</AppButton>
          </PageToolbar> : <>
            {!loading && !loadError && canCreateInternalWork && !staffOptions.length && (
              <Alert severity="warning">記録できるスタッフがいません。管理者にスタッフ名簿の登録とアカウントの紐付けを確認してください。</Alert>
            )}
            {internalWorkPermissions.create === 'all' && !requestAll && (
              <ProxyReturns key={currentOrg.id} organizationId={currentOrg.id}
                month={targetMonth} selectMonth={canViewHistory ? undefined : selectMonth} />
            )}
          </>}
          <PageSection sx={{ py: 0 }}>
            {!recordId && canViewHistory && (
              <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center"
                sx={{ py: 2, borderBottom: 1, borderColor: 'divider' }}>
                <Typography component="h2" variant="h6" sx={{ flexGrow: 1 }}>{canViewAll ? '内勤履歴' : '自分の内勤履歴'}</Typography>
                {canViewAll && staffOptions.length > 0 && (
                  <SelectField label="スタッフ" value={selectedStaffId} onChange={setSelectedStaffId}
                    sx={{ width: 'min(100%, 14rem)' }} options={[{ value: 'all', label: '全員' },
                      ...staffOptions.map(staff => ({ value: staff.id, label: staff.name }))]} />
                )}
                <Box sx={{ width: 'min(100%, 11rem)' }}>
                  <MonthField label="対象月" value={targetMonth} onChange={e => selectMonth(e.target.value)} />
                </Box>
              </Stack>
            )}
            <Stack divider={<Divider />}>
              {loading && !visible.length ? (
                <Box p={3} textAlign="center" color="text.secondary">読み込み中...</Box>
              ) : loadError != null ? (
                <Alert severity="error" action={needsActionRecovery(loadError) ? <RecoveryLogoutButton /> : <AppButton variant="text" intent="secondary" onClick={() => void refresh()}>再試行</AppButton>}>{getActionErrorMessage(loadError)}</Alert>
              ) : !canViewHistory ? (
                <Alert severity="info">内勤履歴の閲覧権限はありません。</Alert>
              ) : recordId && !selected ? (
                <Alert severity="warning">指定された内勤原本を確認できません。</Alert>
              ) : visible.length === 0 ? (
                <Box p={3} textAlign="center" color="text.secondary">この月の内勤実績はありません</Box>
              ) : visible.map((record) => (
                <Box key={record.id} id={'internal-' + record.id} component="article" tabIndex={-1}
                  aria-current={selected || undefined} sx={{ py: 1.5, px: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Stack direction="row" justifyContent="space-between" useFlexGap flexWrap="wrap" spacing={1}>
                    <Box minWidth={0}>
                      <Stack direction="row" spacing={1.5} useFlexGap alignItems="center" flexWrap="wrap">
                        <Typography component={recordId ? 'h2' : 'h3'} variant="subtitle1">{record.title}</Typography>
                        <Typography variant="body2">{labels[record.status]}</Typography>
                      </Stack>
                      <Typography variant="body2">{formatInternalWorkRange(record.start_at, record.end_at)}</Typography>
                      {canViewAll && (
                        <Typography variant="body2" color="text.secondary">
                          {record.staffs?.name ?? 'スタッフ未設定'}
                        </Typography>
                      )}
                    </Box>
                    <Typography variant="subtitle1">{Number(record.work_hours).toFixed(2)}h</Typography>
                  </Stack>
                  <InternalRecordDetails record={record} organizationId={currentOrg.id} original={Boolean(recordId)} />
                </Box>
              ))}
            </Stack>
          </PageSection>
        </Stack>
      </PageBody>
      {!recordId && canCreateInternalWork &&
        <InternalWorkDialog open={openDialog} organizationId={currentOrg.id} staffOptions={staffOptions} mcpPrefill={mcpPrefill} onSaved={receipt=>{
          if(receipt&&receipt.organizationId===currentOrg.id)setLastReceipt({organization_id:receipt.organizationId,staff_id:receipt.staffId,
            request_id:receipt.requestId,scope:currentOrg.role==='owner'?'admin':'own',operation:'internal_create'});
        }} onClose={() => setOpenDialog(false)} />}
    </PageLayout>
  );
}
