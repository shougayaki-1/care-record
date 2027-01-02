'use client';

import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { ActionResultError, getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { needsTransitionReadback, transitionAccessBlocked, type ReportTransitionError, readTransitionReceipt, transitionFailure, transitionRecoveryMessage, transitionReadAccessError } from '@/utils/reportTransitionRecovery';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { commitRecordChange } from '@/utils/recordFeedUpdates';
import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  Box, Typography, CircularProgress, Stack, LinearProgress, Alert, useMediaQuery
} from '@/components/ui/mui';
import DownloadIcon from '@mui/icons-material/Download';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RefreshIcon from '@mui/icons-material/Refresh';
import { IconButton, Tooltip } from '@/components/ui/mui';
import dynamic from 'next/dynamic';
import type { RecordReviewSurface } from '@/hooks/useRecordForm';
import ArticleIcon from '@mui/icons-material/Article';
import DeleteIcon from '@mui/icons-material/Delete';
import RestoreIcon from '@mui/icons-material/Restore';
import SettingsIcon from '@mui/icons-material/Settings';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { Menu, MenuItem } from '@/components/ui/mui';

import { supabase } from '@/lib/supabase';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useRouter } from 'next/navigation';
import { softDeleteReports, transitionReports } from '@/app/actions/reports';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { AppButton, DateTimeField, InnerPageHeader, PageBody, PageLayout, SelectField, TablePageSkeleton } from '@/components/ui';
import { checkManagementPermission, checkRecordPermission } from '@/utils/permissions';
import { rememberReportListReturn, takeReportListReturnPosition } from '@/utils/reportListRecordReturn';
import { rememberReportExportSettingsReturn } from '@/utils/reportExportSettingsReturn';
import { buildRecordPath } from '@/utils/recordNavigation';
import { getReportStatusChipColor, getReportStatusLabel } from '@/utils/reportStatus';
import { designTokens } from '@/theme';
import { useReportExport } from '@/hooks/useReportExport';
import type { Report } from '@/utils/reportExportData';
import { useReportFilters } from '@/hooks/useReportFilters';
import {
  EMPTY_REPORT_PAGE, REPORT_PAGE_SIZE, REPORT_MUTATION_LIMIT, loadReportManifest, revalidateSelectedReports,
  loadReportAiCount, loadReportPage, readTransitionStates, ReportListRequestError, type ReportListFilters,
} from '@/utils/reportListData';
import { RecordListFilterBar } from '@/components/record/RecordListFilterBar';
import { RecordListTable, type RecordListRow } from '@/components/record/RecordListTable';

type ClientData = { id: string; name: string };

const reportDateTimeInJst = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function formatReportDateTime(value: string | null | undefined): string {
  // A missing timestamp is not the Unix epoch.
  if (typeof value !== 'string' || !value.trim()) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const { year, month, day, hour, minute } = Object.fromEntries(
    reportDateTimeInJst.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return `${year}/${month}/${day} ${hour}:${minute}`;
}

function getHelperNames(report: Report): string {
  const values = Array.isArray(report.report_values) ? report.report_values[0] : report.report_values;
  const helpers = values?.helpers;
  if (Array.isArray(helpers) && helpers.length > 0) return helpers.join(', ');
  return report.helper?.name || '不明';
}

const RecordEditor = dynamic(() => import('@/components/record/RecordEditor'), { loading: () => <CircularProgress aria-label="原本を読み込んでいます" /> });
const EMPTY_CLIENTS: ClientData[] = [];
const ROSTER_LOAD_FAILED = '利用者の読み込みに失敗しました';

function requiresClientRosterRecovery(error: unknown) {
  return needsActionRecovery(error) || (error instanceof ActionResultError && error.code === 'FORBIDDEN');
}

const retainAccessError = (error: unknown) => transitionReadAccessError(error) !== null;
const logReportError = (error: unknown) => console.error(error);

type TransitionRecovery = Readonly<{
  error: ActionResultError | null;
  ids: readonly string[];
  originalFilters: ReportListFilters;
}>;

export default function ReportsClientPage() {
  const { currentOrg, userId, loading: wsLoading } = useWorkspace();
  const organizationId = wsLoading ? undefined : currentOrg?.id;

  const loadClients = useCallback(async () => {
    if (!organizationId) return EMPTY_CLIENTS;
    const query = supabase.from('clients').select('id, name').eq('organization_id', organizationId).is('deleted_at', null);
    const { data, error, status } = await Promise.resolve(query).catch(() => { throw new Error(ROSTER_LOAD_FAILED); });
    if (error) {
      // WorkspaceContext recognizes the same structured session error codes.
      // Neither raw provider messages nor transport exceptions prove a session failure.
      if (status === 401 || error.code === 'PGRST301' || error.code === 'PGRST302') {
        throw new ActionResultError('SESSION_EXPIRED', 'セッションを確認できませんでした。再度ログインしてください。');
      }
      if (status === 403 || error.code === '42501') {
        throw new ActionResultError('FORBIDDEN', '利用者の一覧を取得する権限がありません');
      }
      throw new Error(ROSTER_LOAD_FAILED);
    }
    return (data as ClientData[]) || EMPTY_CLIENTS;
  }, [organizationId]);
  const { data: clients, loading: clientsLoading, error: clientsError, refresh: fetchClients } = useRecordQuery({
    organizationId, queryKey: `report-clients/${userId}`, load: loadClients, empty: EMPTY_CLIENTS, onError: logReportError,
    retainErrorUntilSuccess: requiresClientRosterRecovery,
  });
  const clientOptions = clientsError != null || (clientsLoading && clients === EMPTY_CLIENTS) ? undefined : clients;
  const filters = useReportFilters({ userId, organizationId, clients: clientOptions });

  const loadAiCount = useCallback(() => organizationId ? loadReportAiCount(organizationId) : Promise.resolve(0), [organizationId]);
  const { data: aiSentCount } = useRecordQuery({
    organizationId: filters.isExportView ? undefined : organizationId,
    queryKey: `report-ai-count/${userId}`, load: loadAiCount, empty: 0, onError: logReportError,
  });

  if (!currentOrg || !userId) return <TablePageSkeleton />;
  return <WorkspaceReports key={JSON.stringify([userId, currentOrg.id])} currentOrg={currentOrg}
    userId={userId} wsLoading={wsLoading} clients={clientOptions} clientsLoading={clientsLoading}
    clientsError={clientsError} retryClients={fetchClients} filters={filters} aiSentCount={aiSentCount} />;
}

/** Own the in-flight transition and unresolved outcome above filter-keyed
 * lists. Filter/URL changes must not discard the original IDs or unlock writes.
 * A different actor or workspace mounts a different owner. */
function WorkspaceReports({ currentOrg, userId, wsLoading, clients, clientsLoading, clientsError, retryClients, filters, aiSentCount }: {
  currentOrg: NonNullable<ReturnType<typeof useWorkspace>['currentOrg']>;
  userId: string;
  wsLoading: boolean;
  clients?: ClientData[];
  clientsLoading: boolean;
  clientsError: unknown;
  retryClients: () => Promise<void>;
  filters: ReturnType<typeof useReportFilters>;
  aiSentCount: number;
}) {
  const [transitionRecovery, setTransitionRecovery] = useState<TransitionRecovery | null>(null);
  const transitionRef = useRef<TransitionRecovery | null>(null);
  const claimTransition = useCallback((ids: readonly string[], originalFilters: ReportListFilters, error: ActionResultError | null = null) => {
    if (transitionRef.current) return null;
    const entry: TransitionRecovery = { ids: [...ids], originalFilters: { ...originalFilters }, error };
    transitionRef.current = entry;
    setTransitionRecovery(entry);
    return entry;
  }, []);
  const updateTransition = useCallback((entry: TransitionRecovery, error: ActionResultError | null) => {
    if (transitionRef.current !== entry) return;
    const next = error ? { ...entry, error } : null;
    transitionRef.current = next;
    setTransitionRecovery(next);
  }, []);

  if (clientsError != null && (!filters.ready || requiresClientRosterRecovery(clientsError))) {
    return <PageLayout><PageBody><Alert severity="error" action={needsActionRecovery(clientsError)
      ? <RecoveryLogoutButton />
      : <AppButton intent="secondary" disabled={clientsLoading} onClick={() => void retryClients()}>再試行</AppButton>
    }>{getActionErrorMessage(clientsError, ROSTER_LOAD_FAILED)}</Alert></PageBody></PageLayout>;
  }
  if (wsLoading || !filters.ready) return <TablePageSkeleton />;
  const { filterClientId, filterStatus, startDate, endDate, onlyPending, filterShiftId, order, orderBy, isExportView } = filters;
  const scope = JSON.stringify([userId, currentOrg.id, filterClientId, filterStatus, startDate, endDate, onlyPending, filterShiftId, order, orderBy, isExportView]);
  // A new filter/identity resets pagination and selection, while next/previous
  // pages in the same scope preserve the complete selection.
  return <ScopedReports key={scope} userId={userId} currentOrg={currentOrg} clients={clients} clientsError={clientsError} retryClients={retryClients} filters={filters} aiSentCount={aiSentCount} transitionRecovery={transitionRecovery} claimTransition={claimTransition} updateTransition={updateTransition} />;
}

function ScopedReports({ userId, currentOrg, clients, clientsError, retryClients, filters, aiSentCount, transitionRecovery, claimTransition, updateTransition }: {
  userId: string | null;
  currentOrg: NonNullable<ReturnType<typeof useWorkspace>['currentOrg']>;
  clients?: ClientData[];
  clientsError: unknown;
  retryClients: () => Promise<void>;
  filters: ReturnType<typeof useReportFilters>;
  aiSentCount: number;
  transitionRecovery: TransitionRecovery | null;
  claimTransition: (ids: readonly string[], filters: ReportListFilters, error?: ActionResultError | null) => TransitionRecovery | null;
  updateTransition: (entry: TransitionRecovery, error: ActionResultError | null) => void;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const organizationId = currentOrg.id;
  const {
    filterClientId, setFilterClientId, filterStatus, setReviewStatus,
    startDate, setStartDate, endDate, setEndDate, onlyPending,
    filterShiftId, order, setOrder, orderBy, setOrderBy, isCurrentMonth, isExportView, resetFilters,
  } = filters;
  const requestFilters = useMemo<ReportListFilters>(() => ({
    organizationId, filterClientId, filterStatus, startDate, endDate, onlyPending, filterShiftId, order, orderBy,
  }), [organizationId, filterClientId, filterStatus, startDate, endDate, onlyPending, filterShiftId, order, orderBy]);

  const [page, setPage] = useState(0);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [reviewTarget, setReviewTarget] = useState<{ reportId: string; clientId: string; revision: number; updatedAt: string } | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const reviewBusyRef = useRef(false);
  const reviewTransition = useRef<TransitionRecovery | null>(null);
  const [completedReview, setCompletedReview] = useState<{ reportId: string; action: 'approve' | 'remand'; index: number } | null>(null);
  // This page shares the viewport with the application navigation. Use the
  // available work area, not the device's viewport, to open a second pane.
  const viewportWide = useMediaQuery('(min-width: 88rem)');
  const [workArea,setWorkArea] = useState<HTMLDivElement | null>(null);
  const [workAreaWide,setWorkAreaWide] = useState<boolean | null>(null);
  const wide = workAreaWide ?? viewportWide;
  useLayoutEffect(() => {
    if (!workArea || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (!width) return;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // 20rem compact list + approximately 41rem original and gap.
      setWorkAreaWide(width >= 62 * rem);
    });
    observer.observe(workArea);
    return () => observer.disconnect();
  }, [workArea]);
  const body = useRef<HTMLDivElement>(null);
  const previewPanel = useRef<HTMLDivElement>(null);
  const returnPosition = useRef<{ id: string; top: number } | null>(null);
  const returnToken = filters.reportReturnToken ?? null;
  const [resolvedReturn, setResolvedReturn] = useState<string | null>(null);
  const returnReady = !returnToken || resolvedReturn === returnToken;
  const [selectedRows, setSelectedRows] = useState<{ index: number; report: Report }[]>([]);
  const [processing, setProcessing] = useState(false);
  const [transitionReadback, setTransitionReadback] = useState<string | null>(null);
  const recoveryAlert = useRef<HTMLDivElement>(null);
  const readbackAlert = useRef<HTMLDivElement>(null);
  const [selectingAll, setSelectingAll] = useState(false);
  const resultCount = useRef<HTMLElement>(null);
  const resultList = useRef<HTMLDivElement>(null);
  const resumeReview = useRef<{ start: number; handled: Set<string>; returnedReportId?: string } | null>(null);
  const attemptedReturn = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!returnToken || attemptedReturn.current === returnToken || !userId) return;
    attemptedReturn.current = returnToken;
    const hint = takeReportListReturnPosition({ userId, organizationId }, returnToken, requestFilters, isCurrentMonth, isExportView);
    resumeReview.current = hint ? { start: hint.index, handled: new Set(), returnedReportId: hint.reportId } : null;
    // New return supersedes any old selection; the destination reloads through normal authorization.
    setSelectedRows([]);
    setReviewTarget(null);
    setPage(hint?.page ?? 0);
    setResolvedReturn(returnToken);
  }, [returnToken, userId, organizationId, requestFilters, isCurrentMonth, isExportView]);
  // One synchronous owner for formal writes and recovery. The right editor
  // reserves it before confirmation; bulk deletion cannot overlap approval.
  const operationOwner = useRef<'review' | 'bulk' | null>(null);
  const scopeLifetime = useRef<AbortController | null>(null);
  const sessionLifetime = useRef(captureWorkspaceSession());
  const resultLifetime = useRef<AbortController | null>(null);
  const lastRequestedPage = useRef<number | null>(null);
  useLayoutEffect(() => {
    const scope = new AbortController();
    scopeLifetime.current = scope;
    resultLifetime.current = new AbortController();
    lastRequestedPage.current = null;
    return () => {
      scope.abort();
      resultLifetime.current?.abort();
    };
  }, []);

  const invalidateResults = useCallback(() => {
    resultLifetime.current?.abort();
    resultLifetime.current = new AbortController();
    setSelectedRows([]);
  }, []);
  const getOperationSignal = useCallback(() => resultLifetime.current?.signal, []);
  const loadReports = useCallback(async () => {
    // Only a refresh of the displayed page invalidates a selection. Explicit
    // navigation retains IDs across pages in the same filter/scope.
    const signal = scopeLifetime.current?.signal;
    signal?.throwIfAborted();
    if (lastRequestedPage.current === page) invalidateResults();
    setTransitionReadback(null);
    lastRequestedPage.current = page;
    return loadReportPage(requestFilters, page, signal);
  }, [requestFilters, page, invalidateResults]);
  const { data: { reports, total }, loading, error: loadError, refresh: fetchReports, refreshWithResult } = useRecordQuery({
    organizationId: returnReady ? organizationId : undefined, queryKey: `report-page/${page}`, load: loadReports, empty: EMPTY_REPORT_PAGE, onError: logReportError,
    retainErrorUntilSuccess: retainAccessError,
  });

  const pageCount = Math.max(1, Math.ceil(total / REPORT_PAGE_SIZE));
  const invalidPage = !loading && !loadError && page >= pageCount;
  useEffect(() => {
    if (invalidPage) {
      // An update can remove the last page (including a range error after a deletion).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPage(pageCount - 1);
    }
  }, [invalidPage, pageCount]);

  useEffect(() => {
    const alert = transitionReadback && readbackAlert.current
      ? readbackAlert.current : transitionRecovery?.error ? recoveryAlert.current : null;
    if (alert || loadError != null) resumeReview.current = null;
    const resume = resumeReview.current;
    if (!alert && (!resume || processing || loading || invalidPage || transitionRecovery)) return;
    resumeReview.current = null;
    const focusIfLost = () => {
      if (document.activeElement !== document.body) return;
      if (alert) {
        if (alert.isConnected) alert.focus();
        return;
      }
      if (!resume) return;
      const exact = resume.returnedReportId ? reports.findIndex(row => row.id === resume.returnedReportId && row.status === 'pending') : -1;
      const pending = reports.findIndex((row, index) => index >= resume.start &&
        row.status === 'pending' && !resume.handled.has(row.id));
      const other = reports.findIndex(row => row.status === 'pending' && !resume.handled.has(row.id));
      const index = exact >= 0 ? exact : pending >= 0 ? pending : other >= 0 ? other
        : resume.returnedReportId ? reports.findIndex(row => row.id === resume.returnedReportId) : -1;
      const rowId = reports[index]?.id;
      const action = Array.from(resultList.current?.querySelectorAll<HTMLElement>('[data-record-preview]') ?? [])
        .find(node => node.dataset.recordPreview === rowId)
        ?? resultList.current?.querySelector<HTMLElement>(`[data-review-index="${index}"] button`);
      (action ?? resultCount.current)?.focus();
    };
    // A fast response can arrive while the confirmation dialog still owns
    // focus. Wait for its portal to leave without stealing another control's focus.
    const dialog = document.activeElement?.closest('[role="dialog"]');
    if (!dialog) {
      focusIfLost();
      return;
    }
    const observer = new MutationObserver(() => {
      if (dialog.isConnected) return;
      observer.disconnect();
      focusIfLost();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [transitionReadback, transitionRecovery, loadError, reports, processing, loading, invalidPage]);

  // One pinned, independently authorized original. Do not remount it during
  // the refresh following a write: the embedded editor owns its readback.
  const selectedPreview = reviewTarget?.reportId;
  const reviewedRow = reviewTarget && reports.find(row => row.id === reviewTarget.reportId);
  const reviewVisible = !isExportView && loadError == null && Boolean(reviewTarget)
    && Boolean(reviewBusy || (transitionRecovery?.ids.length === 1 && transitionRecovery.ids[0] === reviewTarget?.reportId) || loading || reviewedRow);
  const setReviewLock = useCallback((busy: boolean) => {
    reviewBusyRef.current = busy;
    setReviewBusy(busy);
  }, []);
  const selectReview = (report: Report) => {
    setReviewTarget({ reportId: report.id, clientId: report.clients.id, revision: 0, updatedAt: report.updated_at });
  };
  const closePreview = useCallback(() => {
    if (reviewBusyRef.current || reviewTransition.current) return;
    setReviewTarget(null);
  }, []);
  const closeReviewFromEditor = useCallback(() => {
    // The editor has already checked its synchronous pending/dirty guards.
    // Closing an ambiguous original leaves the parent recovery gate intact.
    setReviewTarget(null);
  }, []);
  const openPreview = (id: string) => {
    if (reviewBusyRef.current || operationOwner.current !== null || controlsDisabled) return;
    const report = reports.find(row => row.id === id);
    if (!report) return;
    if (!wide) {
      handleOpenDetail(report);
      return;
    }
    returnPosition.current = { id, top: body.current?.scrollTop ?? 0 };
    if (reviewTarget?.reportId === id) previewPanel.current?.focus();
    else selectReview(report);
  };
  useLayoutEffect(() => {
    const position = returnPosition.current;
    if (!position) return;
    if (reviewTarget?.reportId === position.id) previewPanel.current?.focus();
    else if (!reviewTarget) {
      returnPosition.current = null;
      if (body.current) body.current.scrollTop = position.top;
      const row = Array.from(resultList.current?.querySelectorAll<HTMLElement>('[data-record-preview]') ?? [])
        .find(node => node.dataset.recordPreview === position.id);
      (row ?? resultCount.current)?.focus();
    }
  }, [reviewTarget]);

  // Keep the selected record fresh on a passive list refresh, or close it if
  // it no longer belongs to this authorized result. Never remount a pending write.
  useEffect(() => {
    if (reviewBusy || transitionRecovery || loading || completedReview || !reviewTarget) return;
    if (!reviewedRow || loadError != null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Reconcile selection with the authenticated result.
      setReviewTarget(null);
    } else if (reviewedRow.updated_at !== reviewTarget.updatedAt) {
      setReviewTarget({ ...reviewTarget, updatedAt: reviewedRow.updated_at, revision: reviewTarget.revision + 1 });
    }
  }, [reviewBusy, transitionRecovery, loading, completedReview, reviewTarget, reviewedRow, loadError]);
  useEffect(() => {
    if (transitionRecovery == null && !reviewBusy) reviewTransition.current = null;
  }, [transitionRecovery, reviewBusy]);

  // Only a proved successful receipt permits a subsequent target. A failed
  // refresh or an original still pending never triggers automatic advance.
  useEffect(() => {
    if (!completedReview || reviewBusy || loading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Successful formal write is consumed only after list revalidation.
    setCompletedReview(null);
    if (loadError != null || transitionRecovery) return;
    const original = reports.find(row => row.id === completedReview.reportId);
    if (onlyPending && completedReview.action === 'approve' && (!original || original.status === 'approved')) {
      const next = reports.find((row, i) => i >= completedReview.index && row.status === 'pending')
        ?? reports.find(row => row.status === 'pending');
      if (next) {
        returnPosition.current = { id: next.id, top: body.current?.scrollTop ?? 0 };
        setReviewTarget({ reportId: next.id, clientId: next.clients.id, revision: 0, updatedAt: next.updated_at });
      } else setReviewTarget(null);
    } else if (original) {
      setReviewTarget(previous => previous?.reportId === original.id ? { ...previous, revision: previous.revision + 1, updatedAt: original.updated_at } : previous);
    } else setReviewTarget(null);
  }, [completedReview, reviewBusy, loading, loadError, reports, onlyPending, transitionRecovery]);

  const startReviewAction = useCallback(() => {
    if (operationOwner.current !== null || reviewTransition.current || transitionRecovery || loading || loadError != null || processing || selectingAll) return false;
    operationOwner.current = 'review';
    setReviewLock(true);
    return true;
  }, [transitionRecovery, loading, loadError, processing, selectingAll, setReviewLock]);
  const finishReviewAction = useCallback(() => {
    if (operationOwner.current === 'review') { operationOwner.current = null; setReviewLock(false); }
  }, [setReviewLock]);
  const beginReviewTransition = useCallback((reportId: string) => {
    if (reportId !== reviewTarget?.reportId || reviewTransition.current || operationOwner.current !== 'review' || processing || selectingAll) return false;
    const entry = claimTransition([reportId], requestFilters);
    if (!entry) return false;
    reviewTransition.current = entry;
    return true;
  }, [reviewTarget, requestFilters, claimTransition, processing, selectingAll]);
  const settleReviewTransition = useCallback((_reportId: string, error: ReportTransitionError | null) => {
    const entry = reviewTransition.current;
    if (!entry) return;
    const blocker = error && (needsTransitionReadback(error) || transitionAccessBlocked(error)) ? error : null;
    updateTransition(entry, blocker);
    // The parent above filter-keyed views owns any unresolved result.
    // Its entry is replaced on a blocker, so the current state is used for readback.
    if (!blocker) reviewTransition.current = null;
  }, [updateTransition]);
  const reviewSuccess = useCallback((reportId: string, action: 'approve' | 'remand') => {
    setCompletedReview({ reportId, action, index: Math.max(0, reports.findIndex(row => row.id === reportId)) });
  }, [reports]);
  const reviewReadback = useCallback(async () => {
    if (!transitionRecovery || transitionRecovery.ids[0] !== reviewTarget?.reportId
        || operationOwner.current !== null || sessionLifetime.current.aborted) return;
    const signal = scopeLifetime.current?.signal;
    operationOwner.current = 'review';
    setProcessing(true);
    try {
      const refreshed = await refreshWithResult();
      sessionLifetime.current.throwIfAborted();
      signal?.throwIfAborted();
      if (refreshed.status === 'failed') throw refreshed.error;
      if (refreshed.status !== 'loaded') {
        setTransitionReadback('一覧の更新を確認できません。再送せず、現在の状態をもう一度確認してください。');
        return;
      }
      updateTransition(transitionRecovery, null);
      reviewTransition.current = null;
      setReviewTarget(null);
    } catch (error) {
      if (signal?.aborted || sessionLifetime.current.aborted) return;
      const accessError = transitionReadAccessError(error);
      if (accessError) updateTransition(transitionRecovery, accessError);
      else setTransitionReadback('一覧の再取得に失敗しました。元の操作は再送せず、現在の状態を確認してください。');
      // No authorized list snapshot: retain the parent recovery gate and
      // remove the stale original. Its generic readback remains available.
      setReviewTarget(null);
    } finally {
      operationOwner.current = null;
      setProcessing(false);
    }
  }, [transitionRecovery, reviewTarget, refreshWithResult, updateTransition]);
  const reviewSurface = useMemo<RecordReviewSurface | null>(() => reviewTarget ? ({
    clientId: reviewTarget.clientId, reportId: reviewTarget.reportId,
    close: closeReviewFromEditor, onTransitionBegin: beginReviewTransition, onTransitionSettled: settleReviewTransition,
    onTransitionSuccess: reviewSuccess, onReadbackComplete: reviewReadback,
  }) : null, [reviewTarget, closeReviewFromEditor, beginReviewTransition, settleReviewTransition, reviewSuccess, reviewReadback]);

  const selectedReports = useMemo(() => [...selectedRows].sort((a, b) => a.index - b.index).map(({ report }) => report), [selectedRows]);
  const selected = useMemo(() => selectedReports.map(({ id }) => id), [selectedReports]);
  const loadAll = (signal?: AbortSignal) => loadReportManifest(requestFilters, total, signal);
  const verifySelected = (pinned: readonly Report[], signal?: AbortSignal) => revalidateSelectedReports(requestFilters, pinned, signal);
  const { exporting, gasProgress, handleExportCSV, handleExportTravelCosts, handleBulkDownloadPDF, handleCreateGasPdf } = useReportExport({
    organizationId, reports: selectedReports, selected, filterShiftId, loadAllReports: loadAll,
    verifySelectedReports: verifySelected, getOperationSignal,
  });
  const controlsDisabled = reviewBusy || loading || loadError != null || invalidPage || selectingAll || processing || exporting || transitionRecovery != null;
  const unavailableExportClient = (isExportView || filters.protectedExportScope) && filterClientId !== 'all' && Boolean(clients && !clients.some(client => client.id === filterClientId));
  const exportDisabled = controlsDisabled || total === 0 || unavailableExportClient;
  const filtered = filterClientId !== 'all' || filterStatus !== 'all' || onlyPending || Boolean(startDate || endDate || filterShiftId);

  const handleSelectAllClick = async (checked: boolean) => {
    if (controlsDisabled || reviewBusyRef.current || operationOwner.current !== null) return;
    setTransitionReadback(null);
    if (!checked) { setSelectedRows([]); return; }
    const signal = getOperationSignal();
    setSelectingAll(true);
    try {
      const all = await loadAll(signal);
      signal?.throwIfAborted();
      setSelectedRows(all.map((report, index) => ({ report, index })));
    } catch (error) {
      if (!signal?.aborted) showToast(error instanceof ReportListRequestError ? error.message : 'すべての記録を選択できませんでした。再試行してください。', 'error');
    } finally { setSelectingAll(false); }
  };
  const handleClick = (id: string) => {
    if (controlsDisabled || reviewBusyRef.current || operationOwner.current !== null) return;
    const row = reports.findIndex((report) => report.id === id);
    if (row < 0) return;
    setTransitionReadback(null);
    setSelectedRows((previous) => previous.some(({ report }) => report.id === id)
      ? previous.filter(({ report }) => report.id !== id)
      : [...previous, { index: page * REPORT_PAGE_SIZE + row, report: reports[row] }]);
  };
  const searchAgain = () => {
    invalidateResults();
    if (page === 0) void fetchReports();
    else setPage(0);
  };

  const readCurrentTransitionStates = async () => {
    if (!transitionRecovery?.error || operationOwner.current !== null || sessionLifetime.current.aborted) return;
    setTransitionReadback(null);
    const signal = scopeLifetime.current?.signal;
    operationOwner.current = 'bulk';
    setProcessing(true);
    try {
      const states = await readTransitionStates(transitionRecovery.originalFilters, transitionRecovery.ids, signal);
      sessionLifetime.current.throwIfAborted();
      signal?.throwIfAborted();
      if (!states) {
        setTransitionReadback('対象の現在の状態をすべて確認できません。元の操作は再送せず、権限と対象を担当者に確認してください。');
        return;
      }
      const refreshed = await refreshWithResult();
      sessionLifetime.current.throwIfAborted();
      signal?.throwIfAborted();
      if (refreshed.status === 'failed') throw refreshed.error;
      if (refreshed.status !== 'loaded') {
        setTransitionReadback('一覧が更新されました。同じ操作を再送せず、現在の状態をもう一度確認してください。');
        return;
      }
      setTransitionReadback(`現在の状態：承認待ち ${states.pending} 件、承認済み ${states.approved} 件、差戻し ${states.remanded} 件。先ほどの操作結果を断定するものではありません。`);
      updateTransition(transitionRecovery, null);
    } catch (error) {
      if (signal?.aborted || sessionLifetime.current.aborted) return;
      const readError = transitionReadAccessError(error);
      if (readError) {
        updateTransition(transitionRecovery, readError);
      } else {
        setTransitionReadback('対象の現在の状態を読み込めませんでした。同じ操作を再送しないでください。');
      }
    } finally {
      operationOwner.current = null;
      setProcessing(false);
    }
  };

  const handleBulk = async (action: 'approve' | 'remand' | 'delete') => {
    if (controlsDisabled || reviewBusyRef.current || operationOwner.current !== null || selected.length === 0 || sessionLifetime.current.aborted) return;
    if (selected.length > REPORT_MUTATION_LIMIT) {
      showToast(`一括操作は${REPORT_MUTATION_LIMIT}件までです。件数を絞ってからやり直してください。`, 'warning');
      return;
    }
    if (action === 'delete' && selectedReports.some(({ status }) => status === 'approved')) {
      showToast('選択項目の中に「承認済み」の記録が含まれています。承認を取り消してから削除してください。', 'warning');
      return;
    }
    const scope = scopeLifetime.current?.signal;
    const signal = getOperationSignal();
    const confirmation = {
      approve: { message: `${selected.length}件を一括承認しますか？`, confirmText: '承認する' },
      remand: { message: `${selected.length}件を一括で差戻ししますか？`, confirmText: '差し戻す' },
      delete: { message: `${selected.length}件を削除しますか？\nこの操作は取り消せません。`, confirmText: '削除する', confirmColor: 'error' as const },
    };
    operationOwner.current = 'bulk';
    setProcessing(true);
    let transitionEntry: TransitionRecovery | null = null;
    setReviewTarget(null);
    try {
      sessionLifetime.current.throwIfAborted();
      signal?.throwIfAborted();
      if (!(await confirm(confirmation[action]))) return;
      sessionLifetime.current.throwIfAborted();
      signal?.throwIfAborted();
      await verifySelected(selectedReports, signal);
      sessionLifetime.current.throwIfAborted();
      signal?.throwIfAborted();
      await commitRecordChange(organizationId, async () => {
        sessionLifetime.current.throwIfAborted();
        signal?.throwIfAborted();
        if (action === 'delete') await readActionResult(softDeleteReports(organizationId, [...selected], '帳票一覧から削除'));
        else {
          transitionEntry = claimTransition(selected, requestFilters);
          if (!transitionEntry) throw new DOMException("Pending transition", "AbortError");
          await readTransitionReceipt(transitionReports(organizationId, [...selected], action), selected);
        }
      });
      // Our successful action intentionally refreshes/invalidate the result
      // generation. Only a scope change should suppress that success message.
      if (sessionLifetime.current.aborted) return;
      if (transitionEntry) updateTransition(transitionEntry, null);
      if (!scope?.aborted) {
        if (action !== 'delete') {
          const handled = new Set(selected);
          const start = reports.findIndex(row => handled.has(row.id));
          resumeReview.current = { start: Math.max(0, start), handled };
        }
        setSelectedRows([]);
        showToast({ approve: '一括承認しました', remand: '差し戻しました', delete: '削除しました' }[action]);
      }
    } catch (error) {
      if (sessionLifetime.current.aborted) return;
      if (transitionEntry) {
        const failure = transitionFailure(error);
        const blocked = needsTransitionReadback(failure) || needsActionRecovery(failure) || failure.code === 'FORBIDDEN';
        // Even if this filter-keyed child unmounted during the write, the
        // workspace-level owner must retain an unknown result.
        updateTransition(transitionEntry, blocked ? failure : null);
        if (!scope?.aborted) {
          invalidateResults();
          setTransitionReadback(null);
          if (!blocked) showToast(failure.message, 'error');
        }
      } else if (!signal?.aborted) {
        const readError = action !== 'delete' ? transitionReadAccessError(error) : null;
        if (readError && !scope?.aborted) {
          invalidateResults();
          setTransitionReadback(null);
          claimTransition(selected, requestFilters, readError);
        } else {
          if (error instanceof ReportListRequestError) setSelectedRows([]);
          else console.error(error);
          showToast(error instanceof ReportListRequestError ? error.message : 'エラーが発生しました', 'error');
        }
      }
    } finally {
      operationOwner.current = null;
      setProcessing(false);
    }
  };

  const getReportDateWarning = (report: Report) => {
      const start = new Date(report.start_at);
      const end = new Date(report.end_at);
      const durationHours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
      if (durationHours < 0) return '終了日時が開始日時より前です';
      if (durationHours > 24) return '期間が24時間を超えています';
      return undefined;
  };

  const handleOpenDetail = (report: Report) => {
    const path = buildRecordPath(report.clients.id, { reportId: report.id });
    const draftKey = path.split('draftKey=')[1];
    if (userId && draftKey) rememberReportListReturn({ userId, organizationId, clientId: report.clients.id,
      reportId: report.id, draftKey }, requestFilters, isCurrentMonth, isExportView, { page, index: reports.findIndex(row => row.id === report.id) });
    router.push(path);
  };
  const listRows: RecordListRow[] = reports.map((report) => {
    const dateWarning = getReportDateWarning(report);
    return {
      id: report.id,
      status: getReportStatusLabel(report.status),
      statusColor: getReportStatusChipColor(report.status),
      start: formatReportDateTime(report.start_at),
      end: formatReportDateTime(report.end_at),
      client: report.clients.name,
      helper: getHelperNames(report),
      dateWarning,
      actions: isExportView ? <AppButton aria-description={dateWarning} size="small" variant={dateWarning ? "outlined" : "text"}
        intent={dateWarning ? 'danger' : 'secondary'} onClick={() => handleOpenDetail(report)}>
        {dateWarning ? '確認・修正' : '詳細'}
      </AppButton> : undefined,
    };
  });
  let headerTitle = "全件表示";
  if (onlyPending) headerTitle = "未承認・差戻し";
  if (isCurrentMonth) headerTitle = "今月の記録";
  if (filterShiftId) headerTitle = "シフト内の記録";
  if (isExportView) headerTitle = "帳票・出力";

  if (loadError != null && needsActionRecovery(loadError)) {
    return <PageLayout><PageBody><Alert severity="error" action={<RecoveryLogoutButton />}>{getActionErrorMessage(loadError, '記録の読み込みに失敗しました')}</Alert></PageBody></PageLayout>;
  }
  // A newer background refresh can supersede our explicit read. Its access
  // failure must take precedence over a retry or a previous count.
  const listAccessError = transitionReadAccessError(loadError);
  const recoveryError = transitionRecovery?.error && (listAccessError ?? transitionRecovery.error);
  const canApproveRecords = checkRecordPermission(currentOrg.effectivePermissions, 'approve', true);
  const canDeleteRecords = checkRecordPermission(currentOrg.effectivePermissions, 'delete', true);

  return (
    <PageLayout>
        <InnerPageHeader titleComponent="h1" title={headerTitle} actions={<>
          <AppButton variant="outlined" intent="secondary" size="small"
            startIcon={!isExportView ? <DownloadIcon /> : undefined}
            disabled={reviewBusy || transitionRecovery != null || processing || selectingAll || exporting}
            onClick={() => {
              if (reviewBusyRef.current || operationOwner.current !== null || transitionRecovery || processing || selectingAll || exporting) return;
              filters.switchMode(!isExportView);
            }}>{isExportView ? '記録一覧へ戻る' : '帳票・出力'}</AppButton>
          {!isExportView ? <>
            <Tooltip title="その他の記録操作">
              <IconButton aria-label="その他の記録操作" aria-haspopup="menu" aria-expanded={Boolean(moreAnchor)}
                disabled={controlsDisabled} onClick={event => setMoreAnchor(event.currentTarget)}><MoreVertIcon /></IconButton>
            </Tooltip>
            <Menu anchorEl={moreAnchor} open={Boolean(moreAnchor)} onClose={() => setMoreAnchor(null)}>
              <MenuItem disabled={controlsDisabled} onClick={() => { setMoreAnchor(null); if (!reviewBusyRef.current && operationOwner.current === null && !transitionRecovery) router.push('/app/reports/deletion-requests'); }}>削除申請を確認</MenuItem>
              <MenuItem disabled={controlsDisabled} onClick={() => { setMoreAnchor(null); if (!reviewBusyRef.current && operationOwner.current === null && !transitionRecovery) router.push('/app/mcp-record-corrections'); }}>保存した訂正案</MenuItem>
            </Menu>
          </> :
          isExportView && checkManagementPermission(currentOrg.effectivePermissions, 'reports')
            && checkManagementPermission(currentOrg.effectivePermissions, 'integrations')
            ? <AppButton size="small" variant="text" intent="secondary" startIcon={<SettingsIcon />}
                disabled={exporting || selectingAll || processing || transitionRecovery != null || reviewBusy || unavailableExportClient}
                onClick={() => {
                  if (sessionLifetime.current.aborted || operationOwner.current !== null || transitionRecovery || exporting || selectingAll || processing || reviewBusyRef.current) return;
                  const token = rememberReportExportSettingsReturn({userId, organizationId}, requestFilters, isCurrentMonth);
                  if (!token) { showToast('検索条件を復元できません。記録一覧から選び直してください。', 'warning'); return; }
                  filters.cancelCanonicalReplace();
                  router.push('/app/settings?tab=google&from=report-export&exportReturn=' + token);
                }}>出力先の設定</AppButton>
            : undefined}
        </>} />

       <PageBody maxWidth={false} ref={body}>
         <Box ref={setWorkArea} data-report-work-area sx={{ display: 'grid', alignItems: 'start', gap: 2,
           gridTemplateColumns: reviewVisible && wide ? 'minmax(20rem, 35%) minmax(0, 1fr)' : 'minmax(0, 1fr)' }}>
         <Box sx={{ minWidth: 0, display: reviewVisible && !wide ? 'none' : 'block' }}>
           {!isExportView && aiSentCount > 0 && <Alert severity="warning" sx={{ mb: 2 }} action={
             <AppButton disabled={reviewBusy || transitionRecovery != null} intent="secondary" variant="text" size="small" onClick={() => router.push('/app/ai-candidates')}>確認する</AppButton>
           }>
             AIから送信された記録が {aiSentCount} 件、管理者の確認を待っています。
           </Alert>}
           {clientsError != null && <Alert severity="warning" sx={{ mb: 2 }} action={<AppButton variant="text" onClick={() => void retryClients()}>利用者一覧を再試行</AppButton>}>
             利用者の絞り込みを読み込めませんでした。他の絞り込みは使えます。
           </Alert>}
           {transitionRecovery && !reviewVisible && <Alert ref={recoveryAlert} tabIndex={-1} severity={recoveryError ? "warning" : "info"}
             sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}>
             <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
               <Typography variant="body2">
                 {recoveryError ? transitionRecoveryMessage(recoveryError) : "処理中です。結果が確認できるまで別の記録操作は行えません。"}
               </Typography>
               {recoveryError && (needsActionRecovery(recoveryError) ? <RecoveryLogoutButton /> :
                 recoveryError.code !== 'FORBIDDEN' && <AppButton intent="secondary" loading={processing}
                   sx={{ flexShrink: 0, minHeight: { xs: 44, sm: 40 } }}
                   onClick={() => void readCurrentTransitionStates()}>現在の状態を確認</AppButton>)}
             </Stack>
           </Alert>}
           {transitionReadback && !listAccessError && <Alert ref={readbackAlert} tabIndex={-1} severity={transitionRecovery ? "warning" : "info"} sx={{ mb: 2 }}>{transitionReadback}</Alert>}
           <RecordListFilterBar source="reports" canViewReports disabled={reviewBusy || transitionRecovery != null}>
             <SelectField label="利用者" value={filterClientId} disabled={!clients || reviewBusy || transitionRecovery != null}
               helperText={unavailableExportClient ? '指定の利用者を確認できません。出力対象を選び直してください。' : !clients && clientsError == null ? '利用者一覧を読み込み中' : undefined}
               onChange={setFilterClientId} options={[{ value: 'all', label: '全員' },
                 ...(unavailableExportClient ? [{value: filterClientId, label: '指定の利用者（確認できません）'}] : []),
                 ...(clients ?? []).map(c => ({ value: c.id, label: c.name }))]} />
             <SelectField label="状態" value={onlyPending && filterStatus === 'all' ? 'unapproved' : filterStatus} onChange={setReviewStatus}
               disabled={reviewBusy || transitionRecovery != null}
               options={[{ value: 'all', label: '全て' }, { value: 'unapproved', label: '未承認・差戻し' },
                 ...['pending', 'approved', 'remanded'].map(value => ({ value, label: getReportStatusLabel(value) }))]} />
             <DateTimeField kind="date" label="開始日" disabled={reviewBusy || transitionRecovery != null} value={startDate} onChange={event => setStartDate(event.target.value)} />
             <DateTimeField kind="date" label="終了日" disabled={reviewBusy || transitionRecovery != null} value={endDate} onChange={event => setEndDate(event.target.value)} />
             <Tooltip title="一覧を更新"><IconButton aria-label="一覧を更新" disabled={reviewBusy || transitionRecovery != null} onClick={searchAgain} sx={{ justifySelf: 'start' }}><RefreshIcon /></IconButton></Tooltip>
             <AppButton disabled={reviewBusy || transitionRecovery != null} intent="secondary" variant="text" onClick={resetFilters} sx={{ justifySelf: 'start' }}>絞り込みを解除</AppButton>
           </RecordListFilterBar>
           
           <Box sx={{ py: 1, px: 0.5, bgcolor: selected.length > 0 ? 'background.tint' : 'background.paper', display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.5, justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'center' }, borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider' }}>
               <Box>
                   <Typography ref={resultCount} tabIndex={-1} variant="body2" color="text.secondary">
                       {transitionRecovery ? '操作結果の確認待ち' : loadError != null ? '検索結果を表示できません' : selected.length > 0 ? `${selected.length} 件選択中` : `検索結果: ${total} 件`}
                   </Typography>
                   {isExportView && !loading && loadError == null && !transitionRecovery && !invalidPage && total > 0 &&
                     <Typography variant="body2">{selected.length ? '出力対象：選択した記録' : '出力対象：検索結果のすべての記録'}</Typography>}
               </Box>
               <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent={{ xs: 'flex-start', sm: 'flex-end' }}>
                 {isExportView && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<DownloadIcon />} onClick={handleExportCSV} disabled={exportDisabled}>CSV</AppButton>}
                 {isExportView && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<DownloadIcon />} onClick={handleExportTravelCosts} disabled={exportDisabled}>交通費精算CSV</AppButton>}
                 {isExportView && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<PictureAsPdfIcon />} onClick={handleBulkDownloadPDF} disabled={exportDisabled}>PDF</AppButton>}
                 {selected.length > 0 ? (
                    <>
                        {isExportView && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<ArticleIcon />} onClick={handleCreateGasPdf} disabled={exportDisabled}>
                            {gasProgress ? '作成中...' : '選択した帳票を作成（Google Drive）'}
                        </AppButton>}
                        {!isExportView && canApproveRecords && <AppButton variant="contained" size="small" startIcon={<CheckCircleIcon />} onClick={() => void handleBulk('approve')} disabled={controlsDisabled} sx={{ boxShadow: 'none' }}>一括承認</AppButton>}
                        {!isExportView && canApproveRecords && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<RestoreIcon />} onClick={() => void handleBulk('remand')} disabled={controlsDisabled}>一括差戻し</AppButton>}
                        {!isExportView && canDeleteRecords && <AppButton variant="outlined" size="small" intent="danger" startIcon={<DeleteIcon />} onClick={() => void handleBulk('delete')} disabled={controlsDisabled}>削除</AppButton>}
                    </>
                 ) : isExportView ? (
                     <AppButton variant="outlined" intent="secondary" size="small" startIcon={<ArticleIcon />} onClick={handleCreateGasPdf} disabled={exportDisabled}>
                        {gasProgress ? '作成中...' : '検索結果の帳票を作成（Google Drive）'}
                     </AppButton>
                 ) : null}
               </Stack>
           </Box>

           {!isExportView && !controlsDisabled && selected.length > 0 && selected.length <= REPORT_MUTATION_LIMIT &&
             selectedRows.some(({ index }) => Math.floor(index / REPORT_PAGE_SIZE) !== page) && (
               <Box component="details" sx={{ overflowWrap: 'anywhere' }}>
                 <Box component="summary" sx={{ cursor: 'pointer', py: 1, minHeight: 44 }}>別ページを含む選択対象を確認</Box>
                 <Box component="ol" tabIndex={0} aria-label="一括操作の対象" sx={{ maxHeight: '14rem', overflow: 'auto', m: 0, pl: 4 }}>
                   {selectedReports.map(report => <li key={report.id}>
                     {report.clients.name}　{formatReportDateTime(report.start_at)} 〜 {formatReportDateTime(report.end_at)}
                     {'　'}{getHelperNames(report)}　{getReportStatusLabel(report.status)}　識別番号 {report.id.slice(-8)}
                   </li>)}
                 </Box>
               </Box>
             )}

           {gasProgress && (
               <Box role="status" sx={{
                   position: 'fixed', bottom: { xs: 'max(16px, env(safe-area-inset-bottom))', sm: 20 }, right: { xs: 16, sm: 20 },
                   width: '18rem', maxWidth: { xs: 'calc(100vw - 32px)', sm: 'calc(100vw - 40px)' }, minWidth: 0,
                   boxSizing: 'border-box', bgcolor: 'background.paper', p: 2, border: '1px solid', borderColor: 'divider',
                   borderRadius: designTokens.radius.independent, boxShadow: designTokens.shadow.floating, zIndex: 9999,
                   overflowWrap: 'anywhere',
               }}>
                   <Typography variant="body2" fontWeight={500}>帳票作成中...</Typography>
                   <Typography variant="body2" display="block" sx={{ mb: 1, maxHeight: '25vh', overflowY: 'auto', overflowWrap: 'anywhere' }}>{gasProgress.currentName}</Typography>
                   <LinearProgress aria-label="帳票作成の進捗" variant="determinate" value={(gasProgress.current / gasProgress.total) * 100} sx={{ width: '100%' }} />
                   <Typography variant="body2" sx={{ mt: 0.5, display: 'block', textAlign: 'right' }}>{gasProgress.current} / {gasProgress.total}</Typography>
               </Box>
           )}

           {transitionRecovery && !reviewVisible ? null : loadError != null ? (
             <Alert severity="error" action={<AppButton variant="text" onClick={() => void fetchReports()}>再試行</AppButton>}>
               {getActionErrorMessage(loadError, '記録の読み込みに失敗しました')}
             </Alert>
           ) : loading || invalidPage ? <CircularProgress aria-label="記録を読み込んでいます" /> : (
             <>
             <Box ref={resultList}>
               <RecordListTable
                 emptyMessage={isExportView ? (filtered ? 'この検索条件に該当する記録がありません。絞り込み条件を確認してください。' : '出力する記録がありません。') : undefined}
                 rows={listRows.map((row, index) => ({
                   ...row, actions: row.actions ? <span data-review-index={index}>{row.actions}</span> : undefined,
                 }))}
                 previewId={selectedPreview}
                 onPreview={isExportView ? undefined : openPreview}
                 compactReview={reviewVisible}
                 previewDisabled={controlsDisabled}
                 selectedIds={selected}
                 onToggle={handleClick}
                 onSelectAll={handleSelectAllClick}
                 allSelected={total > 0 && selected.length === total && reports.every(({ id }) => selected.includes(id))}
                 selectionDisabled={controlsDisabled}
                 sort={{ order, active: orderBy === 'start_at', onChange: () => { if (reviewBusyRef.current || transitionRecovery) return; setOrder(order === 'asc' ? 'desc' : 'asc'); setOrderBy('start_at'); } }}
               />
             </Box>
             {pageCount > 1 && (
               <Stack direction="row" spacing={2} alignItems="center" justifyContent="center" sx={{ mt: 2 }}>
                 <AppButton intent="secondary" variant="outlined" size="small" disabled={controlsDisabled || page === 0} onClick={() => { setReviewTarget(null); setPage(page - 1); }}>前へ</AppButton>
                 <Typography variant="body2">{page + 1} / {pageCount} ページ</Typography>
                 <AppButton intent="secondary" variant="outlined" size="small" disabled={controlsDisabled || page >= pageCount - 1} onClick={() => { setReviewTarget(null); setPage(page + 1); }}>次へ</AppButton>
               </Stack>
             )}
             </>
           )}
         </Box>
         {/* eslint-disable-next-line react-hooks/refs -- The review adapter contains only event callbacks; synchronous locks are read inside those callbacks, never during render. */}
         {reviewVisible && reviewTarget && reviewSurface && <Box component="section" ref={previewPanel} aria-label="提供記録の原本" tabIndex={-1}
           onKeyDown={event => { if (event.key === 'Escape') closePreview(); }}
           sx={{ position: wide ? 'sticky' : 'static', top: 0, minWidth: 0,
             borderLeft: wide ? 1 : 0, borderColor: 'divider', pl: wide ? 2 : 0,
             height: wide ? 'calc(100dvh - 11rem)' : 'min(75dvh, 55rem)', minHeight: '25rem', overflow: 'hidden' }}>
           <RecordEditor key={reviewTarget.reportId + ':' + reviewTarget.revision} review={reviewSurface}
             onReviewBusy={setReviewLock} onReviewActionStart={startReviewAction} onReviewActionEnd={finishReviewAction} externalReviewBusy={processing || selectingAll}
             onOpenFullRecord={() => { if (reviewedRow && !reviewBusyRef.current && operationOwner.current === null && !controlsDisabled) handleOpenDetail(reviewedRow); }} />
         </Box>}
         </Box>
       </PageBody>
    </PageLayout>
  );
}
