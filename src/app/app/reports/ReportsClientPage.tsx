'use client';

import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { ActionResultError, getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { needsTransitionReadback, readTransitionReceipt, transitionFailure, transitionRecoveryMessage, transitionReadAccessError } from '@/utils/reportTransitionRecovery';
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
import SearchIcon from '@mui/icons-material/Search';
import ArticleIcon from '@mui/icons-material/Article';
import DeleteIcon from '@mui/icons-material/Delete';
import RestoreIcon from '@mui/icons-material/Restore';
import SettingsIcon from '@mui/icons-material/Settings';

import { supabase } from '@/lib/supabase';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useRouter } from 'next/navigation';
import { softDeleteReports, transitionReports } from '@/app/actions/reports';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { AppButton, DateTimeField, InnerPageHeader, PageBody, PageLayout, SelectField, SwitchField, TablePageSkeleton } from '@/components/ui';
import { checkManagementPermission, checkRecordPermission } from '@/utils/permissions';
import { rememberReportListReturn, takeReportListReturnPosition } from '@/utils/reportListRecordReturn';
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
  const claimTransition = (ids: readonly string[], originalFilters: ReportListFilters, error: ActionResultError | null = null) => {
    if (transitionRef.current) return null;
    const entry: TransitionRecovery = { ids: [...ids], originalFilters: { ...originalFilters }, error };
    transitionRef.current = entry;
    setTransitionRecovery(entry);
    return entry;
  };
  const updateTransition = (entry: TransitionRecovery, error: ActionResultError | null) => {
    if (transitionRef.current !== entry) return;
    const next = error ? { ...entry, error } : null;
    transitionRef.current = next;
    setTransitionRecovery(next);
  };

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
    filterClientId, setFilterClientId, filterStatus, setFilterStatus,
    startDate, setStartDate, endDate, setEndDate, onlyPending, setOnlyPending,
    filterShiftId, order, setOrder, orderBy, setOrderBy, isCurrentMonth, isExportView, resetFilters,
  } = filters;
  const requestFilters = useMemo<ReportListFilters>(() => ({
    organizationId, filterClientId, filterStatus, startDate, endDate, onlyPending, filterShiftId, order, orderBy,
  }), [organizationId, filterClientId, filterStatus, startDate, endDate, onlyPending, filterShiftId, order, orderBy]);

  const [page, setPage] = useState(0);
  const [previewId, setPreviewId] = useState<string | null>();
  const wide = useMediaQuery('(min-width: 80rem)');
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
    setPreviewId(null);
    setPage(hint?.page ?? 0);
    setResolvedReturn(returnToken);
  }, [returnToken, userId, organizationId, requestFilters, isCurrentMonth, isExportView]);
  const bulkBusy = useRef(false);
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
      const action = resultList.current?.querySelector<HTMLElement>(`[data-review-index="${index}"] button`);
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

  // Only display the already authorized projection of the current page. A
  // preview is independent of the set of rows chosen for bulk operations.
  const preview = !isExportView && !transitionRecovery && !loading && !invalidPage && !loadError
    ? previewId === undefined && wide ? reports[0] : reports.find(row => row.id === previewId)
    : undefined;
  const selectedPreview = preview?.id;
  function openPreview(id: string) {
    returnPosition.current = { id, top: body.current?.scrollTop ?? 0 };
    if (id === previewId) previewPanel.current?.focus();
    else setPreviewId(id);
  }
  useLayoutEffect(() => {
    const position = returnPosition.current;
    if (!position) return;
    if (previewId && selectedPreview === previewId) {
      previewPanel.current?.focus();
    } else if (previewId === null) {
      returnPosition.current = null;
      if (body.current) body.current.scrollTop = position.top;
      const row = Array.from(resultList.current?.querySelectorAll<HTMLElement>('[data-record-preview]') ?? [])
        .find(node => node.dataset.recordPreview === position.id);
      (row ?? resultCount.current)?.focus();
    }
  }, [previewId, selectedPreview]);
  function closePreview() {
    if (preview && returnPosition.current?.id !== preview.id) {
      returnPosition.current = { id: preview.id, top: body.current?.scrollTop ?? 0 };
    }
    setPreviewId(null);
  }

  const selectedReports = useMemo(() => [...selectedRows].sort((a, b) => a.index - b.index).map(({ report }) => report), [selectedRows]);
  const selected = useMemo(() => selectedReports.map(({ id }) => id), [selectedReports]);
  const loadAll = (signal?: AbortSignal) => loadReportManifest(requestFilters, total, signal);
  const verifySelected = (pinned: readonly Report[], signal?: AbortSignal) => revalidateSelectedReports(requestFilters, pinned, signal);
  const { exporting, gasProgress, handleExportCSV, handleExportTravelCosts, handleBulkDownloadPDF, handleCreateGasPdf } = useReportExport({
    organizationId, reports: selectedReports, selected, filterShiftId, loadAllReports: loadAll,
    verifySelectedReports: verifySelected, getOperationSignal,
  });
  const controlsDisabled = loading || loadError != null || invalidPage || selectingAll || processing || exporting || transitionRecovery != null;

  const handleSelectAllClick = async (checked: boolean) => {
    if (controlsDisabled) return;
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
    if (controlsDisabled) return;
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
    if (!transitionRecovery?.error || bulkBusy.current || sessionLifetime.current.aborted) return;
    setTransitionReadback(null);
    const signal = scopeLifetime.current?.signal;
    bulkBusy.current = true;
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
      setTransitionReadback(`現在の状態：承認待ち ${states.pending} 件、承認済み ${states.approved} 件、差し戻し ${states.remanded} 件。先ほどの操作結果を断定するものではありません。`);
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
      bulkBusy.current = false;
      setProcessing(false);
    }
  };

  const handleBulk = async (action: 'approve' | 'remand' | 'delete') => {
    if (controlsDisabled || bulkBusy.current || selected.length === 0 || sessionLifetime.current.aborted) return;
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
    bulkBusy.current = true;
    setProcessing(true);
    let transitionEntry: TransitionRecovery | null = null;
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
      bulkBusy.current = false;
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
      actions: <AppButton aria-description={dateWarning} size="small" variant={dateWarning ? "outlined" : "text"}
        intent={dateWarning ? 'danger' : 'secondary'} onClick={() => handleOpenDetail(report)}>
        {dateWarning ? '確認・修正' : '詳細'}
      </AppButton>,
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
        <InnerPageHeader titleComponent="h1" title={headerTitle} actions={
          !isExportView ? <>
            <AppButton intent="secondary" variant="text" onClick={() => router.push('/app/reports/deletion-requests')}>削除申請を確認</AppButton>
            <AppButton intent="secondary" variant="text" onClick={() => router.push('/app/mcp-record-corrections')}>保存した訂正案</AppButton>
          </> :
          isExportView && checkManagementPermission(currentOrg.effectivePermissions, 'reports')
            && checkManagementPermission(currentOrg.effectivePermissions, 'integrations')
            ? <AppButton size="small" variant="text" intent="secondary" startIcon={<SettingsIcon />}
                disabled={exporting || selectingAll || processing}
                onClick={() => router.push('/app/settings?tab=google&from=report-export')}>出力先の設定</AppButton>
            : undefined
        } />

       <PageBody maxWidth={false} ref={body}>
         <Box sx={{ display: 'grid', alignItems: 'start', gap: 2,
           gridTemplateColumns: preview && wide ? 'minmax(0, 1fr) minmax(20rem, 30%)' : 'minmax(0, 1fr)' }}>
         <Box sx={{ minWidth: 0, display: preview && !wide ? 'none' : 'block' }}>
           {!isExportView && aiSentCount > 0 && <Alert severity="warning" sx={{ mb: 2 }} action={
             <AppButton intent="secondary" variant="text" size="small" onClick={() => router.push('/app/ai-candidates')}>確認する</AppButton>
           }>
             AIから送信された記録が {aiSentCount} 件、管理者の確認を待っています。
           </Alert>}
           {clientsError != null && <Alert severity="warning" sx={{ mb: 2 }} action={<AppButton variant="text" onClick={() => void retryClients()}>利用者一覧を再試行</AppButton>}>
             利用者の絞り込みを読み込めませんでした。他の絞り込みは使えます。
           </Alert>}
           {transitionRecovery && <Alert ref={recoveryAlert} tabIndex={-1} severity={recoveryError ? "warning" : "info"}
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
           <RecordListFilterBar source="reports" canViewReports>
             <SelectField label="利用者" value={filterClientId} disabled={!clients}
               helperText={!clients && clientsError == null ? '利用者一覧を読み込み中' : undefined}
               onChange={setFilterClientId} options={[{ value: 'all', label: '全員' },
                 ...(clients ?? []).map(c => ({ value: c.id, label: c.name }))]} />
             <SelectField label="ステータス" value={filterStatus} onChange={setFilterStatus}
               options={[{ value: 'all', label: '全て' },
                 ...['pending', 'approved', 'remanded'].map(value => ({ value, label: getReportStatusLabel(value) }))]} />
             <DateTimeField kind="date" label="開始日" value={startDate} onChange={event => setStartDate(event.target.value)} />
             <DateTimeField kind="date" label="終了日" value={endDate} onChange={event => setEndDate(event.target.value)} />
             {!isExportView && <SwitchField checked={onlyPending} onChange={event => setOnlyPending(event.target.checked)} label="未承認・差戻しのみ" />}
             <AppButton intent="secondary" startIcon={<SearchIcon />} onClick={searchAgain} sx={{ justifySelf: 'start' }}>検索</AppButton>
             <AppButton intent="secondary" variant="text" onClick={resetFilters} sx={{ justifySelf: 'start' }}>絞り込みをリセット</AppButton>
           </RecordListFilterBar>
           
           <Box sx={{ py: 1, px: 0.5, bgcolor: selected.length > 0 ? 'background.tint' : 'background.paper', display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.5, justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'center' }, borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider' }}>
               <Box>
                   <Typography ref={resultCount} tabIndex={-1} variant="body2" color="text.secondary">
                       {transitionRecovery ? '操作結果の確認待ち' : loadError != null ? '検索結果を表示できません' : selected.length > 0 ? `${selected.length} 件選択中` : `検索結果: ${total} 件`}
                   </Typography>
               </Box>
               <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent={{ xs: 'flex-start', sm: 'flex-end' }}>
                 {isExportView && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<DownloadIcon />} onClick={handleExportCSV} disabled={controlsDisabled}>CSV</AppButton>}
                 {isExportView && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<DownloadIcon />} onClick={handleExportTravelCosts} disabled={controlsDisabled}>交通費精算CSV</AppButton>}
                 {isExportView && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<PictureAsPdfIcon />} onClick={handleBulkDownloadPDF} disabled={controlsDisabled}>PDF</AppButton>}
                 {selected.length > 0 ? (
                    <>
                        {isExportView && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<ArticleIcon />} onClick={handleCreateGasPdf} disabled={controlsDisabled}>
                            {gasProgress ? '作成中...' : '帳票作成(GAS)'}
                        </AppButton>}
                        {!isExportView && canApproveRecords && <AppButton variant="contained" size="small" startIcon={<CheckCircleIcon />} onClick={() => void handleBulk('approve')} disabled={controlsDisabled} sx={{ boxShadow: 'none' }}>一括承認</AppButton>}
                        {!isExportView && canApproveRecords && <AppButton variant="outlined" intent="secondary" size="small" startIcon={<RestoreIcon />} onClick={() => void handleBulk('remand')} disabled={controlsDisabled}>一括差戻し</AppButton>}
                        {!isExportView && canDeleteRecords && <AppButton variant="outlined" size="small" intent="danger" startIcon={<DeleteIcon />} onClick={() => void handleBulk('delete')} disabled={controlsDisabled}>削除</AppButton>}
                    </>
                 ) : isExportView ? (
                     <AppButton variant="outlined" intent="secondary" size="small" startIcon={<ArticleIcon />} onClick={handleCreateGasPdf} disabled={controlsDisabled}>
                        {gasProgress ? '作成中...' : '全件帳票作成'}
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

           {transitionRecovery ? null : loadError != null ? (
             <Alert severity="error" action={<AppButton variant="text" onClick={() => void fetchReports()}>再試行</AppButton>}>
               {getActionErrorMessage(loadError, '記録の読み込みに失敗しました')}
             </Alert>
           ) : loading || invalidPage ? <CircularProgress aria-label="記録を読み込んでいます" /> : (
             <>
             <Box ref={resultList}>
               <RecordListTable
                 rows={listRows.map((row, index) => ({
                   ...row, actions: <span data-review-index={index}>{row.actions}</span>,
                 }))}
                 previewId={selectedPreview}
                 onPreview={isExportView ? undefined : openPreview}
                 selectedIds={selected}
                 onToggle={handleClick}
                 onSelectAll={handleSelectAllClick}
                 allSelected={total > 0 && selected.length === total && reports.every(({ id }) => selected.includes(id))}
                 selectionDisabled={controlsDisabled}
                 sort={{ order, active: orderBy === 'start_at', onChange: () => { setOrder(order === 'asc' ? 'desc' : 'asc'); setOrderBy('start_at'); } }}
               />
             </Box>
             {pageCount > 1 && (
               <Stack direction="row" spacing={2} alignItems="center" justifyContent="center" sx={{ mt: 2 }}>
                 <AppButton intent="secondary" variant="outlined" size="small" disabled={controlsDisabled || page === 0} onClick={() => { setPreviewId(undefined); setPage(page - 1); }}>前へ</AppButton>
                 <Typography variant="body2">{page + 1} / {pageCount} ページ</Typography>
                 <AppButton intent="secondary" variant="outlined" size="small" disabled={controlsDisabled || page >= pageCount - 1} onClick={() => { setPreviewId(undefined); setPage(page + 1); }}>次へ</AppButton>
               </Stack>
             )}
             </>
           )}
         </Box>
         {preview && <Box component="section" ref={previewPanel} aria-label="提供記録の概要" tabIndex={-1}
           onKeyDown={event => { if (event.key === 'Escape') closePreview(); }}
           sx={{ position: wide ? 'sticky' : 'static', top: 0, minWidth: 0,
             borderLeft: wide ? 1 : 0, borderColor: 'divider', pl: wide ? 2 : 0,
             maxHeight: wide ? 'calc(100dvh - 11rem)' : 'none', overflowY: 'auto' }}>
           <Stack direction="row" flexWrap="wrap" useFlexGap alignItems="center" justifyContent="space-between" gap={1}>
             <Typography component="h2" variant="h6">{preview.clients.name}</Typography>
             <AppButton intent="secondary" variant="text" onClick={closePreview}>一覧へ戻る</AppButton>
           </Stack>
           <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 5em) minmax(0, 1fr)', gap: 1.5,
             '& dt': { color: 'text.secondary' }, '& dd': { m: 0, fontVariantNumeric: 'tabular-nums' } }}>
             <dt>ステータス</dt><dd>{getReportStatusLabel(preview.status)}</dd>
             <dt>担当</dt><dd>{getHelperNames(preview)}</dd>
             {preview.segment?.service_type && <><dt>サービス</dt><dd>{preview.segment.service_type.name}</dd></>}
             <dt>提供日時</dt><dd>{formatReportDateTime(preview.start_at)} 〜 {formatReportDateTime(preview.end_at)}</dd>
             {preview.approved_at && <><dt>承認日時</dt><dd>{formatReportDateTime(preview.approved_at)}</dd></>}
             {preview.approved_by_user?.name && <><dt>承認者</dt><dd>{preview.approved_by_user.name}</dd></>}
             <dt>更新日時</dt><dd>{formatReportDateTime(preview.updated_at)}</dd>
           </Box>
           {getReportDateWarning(preview) && <Alert severity="error" sx={{ mb: 1 }}>{getReportDateWarning(preview)}</Alert>}
           <AppButton onClick={() => handleOpenDetail(preview)}>原本を開く</AppButton>
         </Box>}
         </Box>
       </PageBody>
    </PageLayout>
  );
}
