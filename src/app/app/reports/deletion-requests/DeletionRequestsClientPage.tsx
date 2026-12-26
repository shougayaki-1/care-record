'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { Alert, Stack, Typography } from '@/components/ui/mui';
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
    void readActionResult(listDeletionRequests(orgId, 'all', requestId)).then(rows => {
      if (cancelled) return;
      const visible = rows.filter(row => row.organization_id === orgId && row.resource_type === 'report'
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
  }, [orgId, userId, canDecide, requestId, refresh]);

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
    <InnerPageHeader icon={<DeleteOutlineIcon />} title="削除申請" />
    <PageBody>
      <Typography sx={{ mb: 2 }}>本人の申請と、権限のある事業所の申請を確認できます。</Typography>
      {loadError != null && <Alert severity="error" action={needsActionRecovery(loadError)
        ? <RecoveryLogoutButton />
        : <AppButton intent="secondary" onClick={() => { setLoading(true); setLoadError(null); setRefresh(value => value + 1); }}>再試行</AppButton>
      }>{getActionErrorMessage(loadError, '削除申請を取得できませんでした')}</Alert>}
      {loadError == null && <DataTable rows={requests} loading={loading} getRowKey={row => row.id} emptyTitle={requestId ? 'この申請にアクセスできません' : '削除申請はありません'} columns={[
        { key: 'date', header: '申請日時', render: row => new Date(row.requested_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) },
        { key: 'target', header: '対象記録', render: row => row.hold ? null : row.clientId ? <AppButton intent="secondary" variant="text" href={buildRecordPath(row.clientId, { reportId: row.resource_id })}>記録を確認</AppButton> : '閲覧できる記録はありません' },
        { key: 'status', header: '状態', render: row => row.hold ?? (row.rejectOnly ? '承認権限なし・却下のみ可能' : statusLabels[row.status] ?? row.status) },
        { key: 'reason', header: '申請理由', render: row => row.hold ? null : <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.reason}</Typography> },
        { key: 'actions', header: '操作', render: row => row.hold
          ? <AppButton intent="secondary" disabled={processing} onClick={() => void processRequest(row, 'read')}>申請状況を再確認</AppButton>
          : row.status === 'requested' && canDecide ? <Stack direction="row" spacing={1}>
          {canApprove && !row.rejectOnly && <AppButton intent="danger" disabled={processing} onClick={() => setDecision({ request: row, action: 'approve' })}>承認</AppButton>}
          <AppButton intent="secondary" disabled={processing} onClick={() => { setDecision({ request: row, action: 'reject' }); setReason(''); }}>却下</AppButton>
        </Stack> : null },
      ]} />}
      {!requestId && requests.length === 200 && <Typography>最新の200件を表示しています。</Typography>}
      {decision && <AppDialog title={decision.action === 'approve' ? '削除申請を承認' : '削除申請を却下'} open loading={processing}
        onClose={() => { setDecision(null); setReason(''); }} actions={<>
        <AppButton intent="secondary" disabled={processing} onClick={() => { setDecision(null); setReason(''); }}>キャンセル</AppButton>
        <AppButton intent={decision.action === 'approve' ? 'danger' : 'warning'} loading={processing}
          disabled={decision.action === 'reject' && (reason.trim().length < 2 || reason.trim().length > 500)}
          onClick={() => void processRequest(decision.request, decision.action)}>
          {decision.action === 'approve' ? '承認する' : '却下する'}
        </AppButton>
      </>}>
        {decision.action === 'approve' ? <Typography>申請された記録を論理削除します。</Typography> :
          <AppTextField label="却下理由" multiline minRows={3} fullWidth value={reason} onChange={event => setReason(event.target.value)} helperText="2〜500文字で入力してください" />}
      </AppDialog>}
    </PageBody>
  </PageLayout>;
}
