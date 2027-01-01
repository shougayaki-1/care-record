'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { Alert, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@/components/ui/mui';
import { AppButton, AppDialog, AppTextField, DataTable, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { approveDeletionRequest, listDeletionRequests, rejectDeletionRequest } from '@/app/actions/deletionRequests';
import { ActionResultError, getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { checkManagementPermission } from '@/utils/permissions';
import { buildRecordPath } from '@/utils/recordNavigation';
import type { Database } from '@/types/database.generated';

type Request = Database['public']['Tables']['deletion_requests']['Row'] & { clientId: string | null };
const statusLabels: Record<string, string> = { requested: '確認待ち', approved: '承認済み', completed: '削除完了', rejected: '却下' };

export default function DeletionRequestsClientPage() {
  const { currentOrg, userId, loading, workspaceSelectionPending, status } = useWorkspace();
  const ids = useSearchParams().getAll('requestId');
  if (loading || workspaceSelectionPending || status !== 'ready' || !currentOrg || !userId) return null;
  const canDecide = checkManagementPermission(currentOrg.effectivePermissions, 'reports');
  const deleteScope = currentOrg.effectivePermissions.records.delete;
  const canApprove = canDecide && (deleteScope === 'all' || deleteScope === 'assigned');
  const requestId = ids[0]?.toLowerCase();
  if (ids.length === 0 ? !canDecide : ids.length !== 1 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
    return <Alert severity="warning">この申請にアクセスできません</Alert>;
  }

  return <RequestView key={JSON.stringify([currentOrg.id, userId, currentOrg.role, currentOrg.effectivePermissions, requestId])}
    orgId={currentOrg.id} userId={userId} canDecide={canDecide} canApprove={canApprove} requestId={requestId} />;
}

type Row = Request & { hold?: string; rejectOnly?: boolean };
type Submission = { request: Row; state: 'uncertain' | 'approval-denied' | 'reject-only' };
const sameRequest = (a: Request, b: Request) => a.id === b.id && a.organization_id === b.organization_id
  && a.resource_type === b.resource_type && a.resource_id === b.resource_id && a.requested_by === b.requested_by;
type Decision = { request: Row; action: 'approve' | 'reject' };

function RequestView({ orgId, userId, canDecide, canApprove, requestId }: {
  orgId: string; userId: string; canDecide: boolean; canApprove: boolean; requestId?: string;
}) {
  const { showToast } = useToast();
  const [requests, setRequests] = useState<Row[]>([]);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [pendingOnly, setPendingOnly] = useState(false);
  const [atLimit, setAtLimit] = useState(false);
  const [lastResult, setLastResult] = useState('');
  const recovery = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [processing, setProcessing] = useState(false);
  const locked = useRef(false);
  const submitted = useRef(new Map<string, Submission>());
  const active = useRef(false);

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Ask for pending requests before the server's 200-row limit. A client-side
    // filter of the latest mixed statuses could miss older requests entirely.
    void readActionResult(listDeletionRequests(orgId, pendingOnly ? 'requested' : 'all', requestId)).then(rows => {
      if (cancelled) return;
      setAtLimit(rows.length === 200);
      const visible = rows.filter(row => (!pendingOnly || row.status === 'requested') && row.organization_id === orgId && row.resource_type === 'report'
        && (!requestId || row.id === requestId) && (canDecide || row.requested_by === userId));
      // Do not restore a different request under a previously submitted ID.
      setRequests(requestId && rows.length !== 1 ? [] : visible.flatMap(row => {
        const prior = submitted.current.get(row.id);
        if (prior && !sameRequest(prior.request, row)) return [];
        if (!prior || row.status !== 'requested') return [row];
        return prior.state === 'reject-only'
          ? [{ ...row, rejectOnly: true }]
          : [{ ...row, hold: '再送せずに申請状況を確認してください。' }];
      }));
    }).catch(cause => {
      if (!cancelled) {
        setRequests([]);
        setLoadError(cause);
      }
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [orgId, userId, canDecide, requestId, refresh, pendingOnly]);

  useEffect(() => {
    if (processing || loading) return;
    const target = loadError != null && submitted.current.size > 0 ? recovery.current
      : lastResult ? summary.current : null;
    if (!target) return;
    // A dialog can release focus before its background becomes accessible.
    // Wait for both, without pulling focus back from another control.
    const dialog = document.activeElement?.closest('[role="dialog"]');
    const restore = () => {
      if (dialog?.isConnected || target.closest('[aria-hidden="true"], [inert]')) return false;
      if (document.activeElement === document.body) target.focus();
      return true;
    };
    if (restore()) return;
    const observer = new MutationObserver(() => {
      if (restore()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['aria-hidden', 'inert'] });
    return () => observer.disconnect();
  }, [lastResult, processing, loading, loadError]);

  const held = requests.some(row => row.hold);
  const listBusy = loading || processing || !!decision || held;
  const readList = (pending: boolean) => {
    if (requestId || !canDecide || locked.current || listBusy) return;
    setPendingOnly(pending);
    setRequests([]);
    setLoading(true);
    setAtLimit(false);
    setLastResult('');
    setLoadError(null);
    setRefresh(value => value + 1);
  };

  const replace = (request: Row, next: Row) => {
    if (active.current) setRequests(rows => rows.map(row => row.id === request.id ? next : row));
  };

  const hold = (request: Row, message: string, cause?: unknown) => {
    if (!active.current) return;
    if (needsActionRecovery(cause) || (cause instanceof ActionResultError && cause.code === 'FORBIDDEN')) {
      setRequests([]);
      setLoadError(cause);
      return;
    }
    replace(request, { ...request, hold: message });
  };

  // A read can race a committed decision. Never unlock a second write on a pending snapshot.
  const processRequest = async (request: Row, action: Decision['action'] | 'read') => {
    if (!active.current || locked.current || !canDecide || request.status !== 'requested'
      || (action === 'approve' && !canApprove)
      || (action !== 'read' && submitted.current.has(request.id)
        && !(action === 'reject' && submitted.current.get(request.id)?.state === 'reject-only'))
      || !requests.includes(request) || Boolean(request.hold) !== (action === 'read')) return;
    locked.current = true;
    setLastResult('');
    setProcessing(true);
    let reading = action === 'read';
    try {
      if (action !== 'read') {
        submitted.current.set(request.id, { request, state: 'uncertain' });
        const result = await readActionResult(action === 'approve'
          ? approveDeletionRequest(orgId, request.id)
          : rejectDeletionRequest(orgId, request.id, reason));
        if (!active.current) return;
        if (result?.success !== true) {
          hold(request, '処理結果を確認できません。再送せずに申請状況を確認してください。');
          return;
        }
        showToast(action === 'approve' ? '削除申請を承認しました' : '削除申請を却下しました');
        reading = true;
        setDecision(null);
        setReason('');
        replace(request, { ...request, hold: '申請状況を確認しています。' });
      }
      const rows = await readActionResult(listDeletionRequests(orgId, 'all', request.id));
      const fresh = rows[0];
      if (!active.current) return;
      if (rows.length !== 1 || !fresh || !sameRequest(request, fresh)) {
        // A missing/mismatched target may indicate permission loss. Hide the
        // entire old snapshot until a new scoped list succeeds.
        setRequests([]);
        setLoadError(new ActionResultError('FORBIDDEN', 'この申請にアクセスできません。'));
      } else if (fresh.status === 'requested') {
        const prior = submitted.current.get(request.id);
        if (action === 'read' && prior?.state === 'approval-denied' && sameRequest(prior.request, fresh)) {
          submitted.current.set(request.id, { request: fresh, state: 'reject-only' });
          replace(request, { ...fresh, rejectOnly: true });
        } else {
          hold(request, '確認待ちです。再送せずに時間をおいて再確認してください。');
        }
      } else if (pendingOnly && !['approved', 'completed', 'rejected'].includes(fresh.status)) {
        hold(request, '処理結果を確認できません。再送せずに申請状況を確認してください。');
      } else if (pendingOnly) {
        // Only an exact, non-pending readback removes the row. Never infer a
        // successful decision from the original write or a missing result.
        setRequests(rows => rows.filter(row => row.id !== request.id));
        setLastResult('再確認した申請の状態：' + statusLabels[fresh.status] + '。');
      } else {
        replace(request, fresh);
      }
    } catch (cause) {
      // Only the typed server permission denial, not transport or audit
      // failure, establishes the approval was refused before the mutation.
      if (!reading && action === 'approve' && cause instanceof ActionResultError && cause.code === 'FORBIDDEN') {
        submitted.current.set(request.id, { request, state: 'approval-denied' });
      }
      hold(request, reading ? '申請状況を取得できませんでした。' : '処理結果を確認できません。再送せずに申請状況を確認してください。', cause);
    } finally {
      locked.current = false;
      if (active.current) {
        setDecision(null);
        setReason('');
        setProcessing(false);
      }
    }
  };

  return <PageLayout>
    <InnerPageHeader icon={<DeleteOutlineIcon />} title="削除申請" actions={
      canDecide && !requestId && !processing && !decision && !held && loadError == null
        ? <AppButton href="/app/reports" intent="secondary" variant="text">提供記録一覧に戻る</AppButton> : undefined
    } />
    <PageBody>
      <Typography sx={{ mb: 2 }}>本人の申請と、権限のある事業所の申請を確認できます。記録は別タブで開き、確認後にこの申請一覧へ戻れます。</Typography>
      {canDecide && !requestId && loadError == null && <Stack spacing={1} sx={{ mb: 2 }}>
        <ToggleButtonGroup exclusive size="small" aria-label="削除申請の表示対象"
          value={pendingOnly ? 'pending' : 'all'} disabled={listBusy}
          onChange={(_, value: string | null) => { if (value !== null) readList(value === 'pending'); }}>
          <ToggleButton value="all">すべての状態</ToggleButton>
          <ToggleButton value="pending">確認待ちのみ</ToggleButton>
        </ToggleButtonGroup>
        {pendingOnly && atLimit && <AppButton variant="text" intent="secondary"
            disabled={listBusy} onClick={() => readList(true)}>確認待ちを再取得</AppButton>}
        {!loading && <Typography ref={summary} tabIndex={-1} role="status" variant="body2">
          {lastResult}{pendingOnly ? '確認待ち' : 'すべての状態'}の申請を{requests.length}件表示中です。
          {atLimit && (pendingOnly ? '取得上限は200件です。処理後は再取得して、以前の申請も確認してください。' : '最新の200件を表示しています。')}
          {held && '処理結果が未確認の申請を含みます。申請状況を再確認してから表示対象を切り替えてください。'}
        </Typography>}
      </Stack>}
      {loadError != null && <Alert ref={recovery} tabIndex={-1} severity="error" action={needsActionRecovery(loadError)
        ? <RecoveryLogoutButton />
        : <AppButton intent="secondary" onClick={() => { setLoading(true); setLoadError(null); setRefresh(value => value + 1); }}>再試行</AppButton>
      }>{getActionErrorMessage(loadError, '削除申請を取得できませんでした')}</Alert>}
      {loadError == null && <DataTable rows={requests} loading={loading} getRowKey={row => row.id} emptyTitle={requestId ? 'この申請にアクセスできません'
        : pendingOnly ? '取得した一覧に確認待ちの申請はありません' : '削除申請はありません'} columns={[
        { key: 'date', header: '申請日時', render: row => new Date(row.requested_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) },
        { key: 'target', header: '対象記録', render: row => row.hold ? null : row.clientId ? <AppButton intent="secondary" variant="text" href={buildRecordPath(row.clientId, { reportId: row.resource_id })}
          target="_blank" rel="noopener noreferrer" endIcon={<OpenInNewIcon />} aria-label="記録を確認（別タブ）">記録を確認</AppButton> : '閲覧できる記録はありません' },
        { key: 'status', header: '状態', render: row => row.hold ?? (row.rejectOnly ? '承認権限なし・却下のみ可能' : statusLabels[row.status] ?? row.status) },
        { key: 'reason', header: '申請理由', render: row => row.hold ? null : <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.reason}</Typography> },
        { key: 'actions', header: '操作', render: row => row.hold
          ? <AppButton intent="secondary" disabled={processing} onClick={() => void processRequest(row, 'read')}>申請状況を再確認</AppButton>
          : row.status === 'requested' && canDecide ? <Stack direction="row" spacing={1}>
          {canApprove && !row.rejectOnly && <AppButton intent="danger" disabled={processing} onClick={() => setDecision({ request: row, action: 'approve' })}>承認</AppButton>}
          <AppButton intent="secondary" disabled={processing} onClick={() => { setDecision({ request: row, action: 'reject' }); setReason(''); }}>却下</AppButton>
        </Stack> : null },
      ]} />}
      {decision && <AppDialog title={decision.action === 'approve' ? '削除申請を承認' : '削除申請を却下'} open loading={processing}
        onClose={() => { setDecision(null); setReason(''); }} actions={<>
        <AppButton intent="secondary" disabled={processing} onClick={() => { setDecision(null); setReason(''); }}>キャンセル</AppButton>
        <AppButton intent={decision.action === 'approve' ? 'danger' : 'warning'} loading={processing}
          disabled={decision.action === 'reject' && (reason.trim().length < 2 || reason.trim().length > 500)}
          onClick={() => void processRequest(decision.request, decision.action)}>
          {decision.action === 'approve' ? '承認する' : '却下する'}
        </AppButton>
      </>}>
        {decision.action === 'approve' ? <Typography>申請された記録を一覧から削除します。既存の履歴は保持されます。</Typography> :
          <AppTextField label="却下理由" multiline minRows={3} fullWidth value={reason} onChange={event => setReason(event.target.value)} helperText="2〜500文字で入力してください" />}
      </AppDialog>}
    </PageBody>
  </PageLayout>;
}
