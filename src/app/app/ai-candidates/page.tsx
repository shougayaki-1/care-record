'use client';

import { z } from 'zod';
import { reviewedInterval } from '@/lib/ai/reviewedInterval';
import { ActionResultError, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { commitRecordChange } from '@/utils/recordFeedUpdates';
import { Suspense, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Alert, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useAsyncRecordAction } from '@/hooks/useAsyncRecordAction';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { supabase } from '@/lib/supabase';
import { approveAiCandidate } from '@/app/actions/aiCandidates';
import { DEFAULT_TEMPLATE, type FormItem } from '@/constants/formTemplates';
import { AiImportReviewTable, type ReviewRow } from '@/components/ui/AiImportReviewTable';
import { RawExtractionResponseSchema } from '@/lib/ai/mcpCandidateSchema';
import { uniqueCandidateNames } from '@/lib/ai/matchCandidate';
import { prepareSubmittedCandidate, selectSubmittedClient, visibleReviewRow, type SubmittedRow } from './submittedCandidate';
import { checkManagementPermission } from '@/utils/permissions';
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh';
import { AppButton, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { RecordListFilterBar } from '@/components/record/RecordListFilterBar';

type Candidate = {
  id: string;
  source_file_name: string;
  payload: unknown;
};
type NamedId = { id: string; name: string };
type CandidateLoad =
  | { orgId: string; phase: 'loading'; message: string | null }
  | { orgId: string; phase: 'failed'; message: string }
  | { orgId: string; phase: 'ready'; message: null };
const CANDIDATE_LIST_LIMIT = 100;

const APPROVAL_FAILED = '承認に失敗しました。入力内容は保持しています。もう一度承認してください。';
const APPROVAL_UNKNOWN = '承認結果を確認できませんでした。入力内容は保持しています。再承認の前に、提供記録一覧で承認済みか確認してください。';

export default function AiCandidatesPage() {
  return <Suspense fallback={<Typography role="status">AI取込候補を読み込み中です。</Typography>}><ScopedCandidatesPage /></Suspense>;
}

function ScopedCandidatesPage() {
  const params = useSearchParams();
  const ids = params.getAll('candidate_id');
  const target = ids.length === 1 && z.uuid().safeParse(ids[0]).success ? ids[0] : null;
  const invalidTarget = ids.length > 0 && !target;
  const { currentOrg } = useWorkspace();
  const canReview = Boolean(currentOrg && checkManagementPermission(currentOrg.effectivePermissions, 'reports'));
  if (invalidTarget) return <Alert severity="warning" action={<AppButton href="/app/ai-candidates" variant="text">候補一覧に戻る</AppButton>}>候補IDを確認できません。候補一覧から選択してください。</Alert>;
  return <CandidateList key={JSON.stringify([currentOrg?.id, canReview, target])} currentOrg={currentOrg} canReview={canReview} target={target} />;
}

function CandidateList({ currentOrg, canReview, target }: {
  currentOrg: ReturnType<typeof useWorkspace>['currentOrg'];
  canReview: boolean;
  target: string | null;
}) {
  const { pending: saving, error: actionError, errorCause: actionErrorCause, run, isRunning } = useAsyncRecordAction(currentOrg?.id);
  const confirm = useConfirm();
  const [rows, setRows] = useState<SubmittedRow[]>([]);
  const [limitReachedOrgId, setLimitReachedOrgId] = useState<string | null>(null);
  const limitReached = Boolean(currentOrg && limitReachedOrgId === currentOrg.id);
  const [clients, setClients] = useState<NamedId[]>([]);
  const [helpers, setHelpers] = useState<NamedId[]>([]);
  const [namesOmitted, setNamesOmitted] = useState(false);
  const [templatesByClient, setTemplatesByClient] = useState<Record<string, FormItem[]>>({});
  const [loadState, setLoadState] = useState<CandidateLoad | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const retryFocus = useRef<{ orgId: string; attempt: number; control: HTMLButtonElement } | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const scopedLoad = loadState?.orgId === currentOrg?.id ? loadState : null;
  const loading = !scopedLoad || scopedLoad.phase === 'loading';
  const loadError = scopedLoad?.message ?? null;

  const retryLoad = (event: MouseEvent<HTMLButtonElement>) => {
    if (!currentOrg || loading || !loadError) return;
    retryFocus.current = { orgId: currentOrg.id, attempt: loadAttempt + 1, control: event.currentTarget };
    setLoadState({ orgId: currentOrg.id, phase: 'loading', message: loadError });
    setLoadAttempt((attempt) => attempt + 1);
  };

  useEffect(() => {
    if (!currentOrg) {
      return;
    }
    let active = true;
    const takeRetryControl = () => {
      const retry = retryFocus.current;
      if (retry?.orgId !== currentOrg.id || retry.attempt !== loadAttempt) return null;
      retryFocus.current = null;
      return retry.control;
    };
    const publishFailure = (message: string) => {
      if (!active) return;
      takeRetryControl();
      setLoadState({ orgId: currentOrg.id, phase: 'failed', message });
    };
    const load = async () => {
      setLoadState((previous) => ({
        orgId: currentOrg.id,
        phase: 'loading',
        message: previous?.orgId === currentOrg.id ? previous.message : null,
      }));
      // The requested ID is a filter, never permission or approval. The existing
      // browser session and organization RLS still guard the same query.
      const candidates = supabase.from('ai_import_candidates')
        .select('id, source_file_name, payload')
        .eq('organization_id', currentOrg.id);
      const scopedCandidates = target ? candidates.eq('id', target) : candidates;
      const [candidateResult, clientResult, helperResult] = await Promise.all([
        scopedCandidates.order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .limit(target ? 1 : CANDIDATE_LIST_LIMIT),
        supabase.from('clients').select('id, name', { count: 'exact' }).eq('organization_id', currentOrg.id).is('archived_at', null).order('name'),
        supabase.from('staffs').select('id, name', { count: 'exact' }).eq('organization_id', currentOrg.id).is('deleted_at', null).order('name'),
      ]);
      if (!active) return;
      if (candidateResult.error || clientResult.error || helperResult.error) {
        publishFailure('AI取込候補を読み込めませんでした。ログイン状態と事業所を確認してください。');
        return;
      }
      // A truncated result can make a namesake appear unique. Check the total under the same RLS filters.
      if (canReview && (!clientResult.data || clientResult.count !== clientResult.data.length
        || !helperResult.data || helperResult.count !== helperResult.data.length)) {
        publishFailure('利用者・スタッフの一覧が揃わないため、候補の照合を保留しています。');
        return;
      }
      const clientRows = uniqueCandidateNames((clientResult.data ?? []) as NamedId[]);
      const helperRows = uniqueCandidateNames((helperResult.data ?? []) as NamedId[]);
      setNamesOmitted(clientRows.length !== clientResult.data?.length || helperRows.length !== helperResult.data?.length);
      const { data: templateRows, error: templateError, count } = clientRows.length > 0
        ? await supabase.from('form_templates').select('client_id, schema', { count: 'exact' }).in('client_id', clientRows.map((client) => client.id))
        : { data: [], error: null, count: 0 };
      if (!active) return;
      if (templateError || (canReview && (!templateRows || count !== templateRows.length))) {
        publishFailure('記録フォームを読み込めませんでした。');
        return;
      }
      // Only an absent row permits the default. Never choose between multiple forms by response order.
      const templates: Record<string, FormItem[]> = {};
      const remaining = new Set(clientRows.map(client => client.id));
      for (const item of canReview ? templateRows ?? [] : []) {
        if (!remaining.delete(item.client_id) || !Array.isArray(item.schema)) {
          publishFailure('記録フォームを読み込めませんでした。');
          return;
        }
        templates[item.client_id] = item.schema as FormItem[];
      }
      setClients(clientRows);
      setHelpers(helperRows);
      setTemplatesByClient(Object.fromEntries(clientRows.map(({ id }) => [id, templates[id] ?? DEFAULT_TEMPLATE])));
      const nextRows: SubmittedRow[] = ((candidateResult.data ?? []) as Candidate[]).map((candidate, index) => {
        const parsed = RawExtractionResponseSchema.safeParse({ records: [candidate.payload] });
        if (!parsed.success) {
          return {
            id: candidate.id, fileIndex: index, fileName: candidate.source_file_name || 'AIチャットのPDF',
            fileType: '', previewUrl: null, fileCount: 1, sourceKind: 'ai_chat', result: null,
            errorMessage: 'AIのデータ形式が不正です', date: '', startAt: '', endAt: '', travelTime: '',
            clientId: null, helperId: null, status: 'error' as const,
          };
        }
        const raw = parsed.data.records[0];
        const { result, clientId, helperId } = prepareSubmittedCandidate(raw, clientRows, helperRows, templates);
        return {
          id: candidate.id, fileIndex: index, fileName: candidate.source_file_name || 'AIチャットのPDF',
          fileType: '', previewUrl: null, fileCount: 1, sourceKind: 'ai_chat', result,
          date: result.meta.date ?? '', startAt: result.meta.start_at ?? '', endAt: result.meta.end_at ?? '',
          travelTime: result.meta.travel_time_hours == null ? '' : String(result.meta.travel_time_hours),
          clientId, helperId, status: 'pending' as const,
          source: canReview ? { raw, drafts: new Map() } : undefined,
        };
      });
      setRows(nextRows);
      setLimitReachedOrgId(nextRows.length >= CANDIDATE_LIST_LIMIT ? currentOrg.id : null);
      // Move focus before the successful render removes the retry control.
      const control = takeRetryControl();
      if (control?.isConnected && document.activeElement === control && document.hasFocus()) {
        listHeading.current?.focus({ preventScroll: true });
      }
      setLoadState({ orgId: currentOrg.id, phase: 'ready', message: null });
    };
    void load().catch(() => publishFailure('AI取込候補を読み込めませんでした。ログイン状態と事業所を確認してください。'));
    return () => { active = false; };
  }, [currentOrg, loadAttempt, canReview, target]);

  const handleRowChange = useCallback((id: string, changes: Partial<ReviewRow>) => {
    if (isRunning()) return;
    if (changes.status === 'skipped' && currentOrg && canReview) {
      void (async () => {
        const outcome = await run(() => commitRecordChange(currentOrg.id, async () => {
          const result = await supabase.rpc('discard_ai_import_candidate', { p_organization_id: currentOrg.id, p_candidate_id: id });
          if (result.error) throw result.error;
        }), {
          confirm: () => confirm({ message: 'このAI送信を却下しますか？', confirmText: '却下する', confirmColor: 'error' }),
          successMessage: 'AI送信を却下しました', errorMessage: 'AI送信を却下できませんでした。もう一度操作してください。',
        });
        if (outcome.ok) setRows((previous) => previous.filter((row) => row.id !== id));
      })();
      return;
    }
    setRows((previous) => previous.map((row) => {
      if (row.id !== id) return row;
      if (changes.clientId !== undefined) return selectSubmittedClient(row, changes.clientId, clients, helpers, templatesByClient);
      const contentChanged = Object.keys(changes).some((key) => key !== 'status');
      // Editing is not evidence that an earlier approval failed. Keep its notice until another attempt.
      return { ...row, ...changes, ...(contentChanged ? { status: 'pending' as const } : {}) };
    }));
  }, [canReview, confirm, currentOrg, isRunning, run, clients, helpers, templatesByClient]);

  const handleApproveRow = useCallback(async (id: string): Promise<boolean> => {
    if (!currentOrg || !canReview) return false;
    const row = rows.find((item) => item.id === id);
    let failure = APPROVAL_FAILED;
    const outcome = await run(async () => {
      setRows((previous) => previous.map((item) => item.id === id ? { ...item, saveError: undefined } : item));
      if (!row?.result || !row.clientId || !row.helperId || !row.travelMethod || row.travelCostYen === undefined) throw new Error('利用者・スタッフ・交通費を確認してください');
      const interval = reviewedInterval(row);
      if (!interval) {
        failure = '記録日・開始時刻・終了時刻を修正してください。入力内容は保持しています。';
        throw new Error(failure);
      }
      const travelTime = row.travelTime?.trim() ?? '';
      if (travelTime && (!Number.isFinite(Number(travelTime)) || Number(travelTime) < 0)) {
        throw new Error('移動時間を確認してください');
      }
      const payload = {
        candidateId: id,
        organizationId: currentOrg.id,
        clientId: row.clientId,
        ...interval,
        staffId: row.helperId,
        travelMethod: row.travelMethod,
        travelCostYen: Number(row.travelCostYen),
        values: {
          ...row.result.values,
          ...(travelTime ? { travel_time: travelTime } : {}),
        },
      } satisfies Parameters<typeof approveAiCandidate>[0];
      // A lost acknowledgement can follow a committed write. Check before refreshing or retrying.
      failure = APPROVAL_UNKNOWN;
      await commitRecordChange(currentOrg.id, async () => {
        const approved = await readActionResult(approveAiCandidate(payload));
        if (!z.uuid().safeParse(approved?.reportId).success) throw new Error(APPROVAL_UNKNOWN);
      });
    }, {
      successMessage: 'AI送信を確認し、提供記録を承認しました',
      errorMessage: (error) => {
        if (error instanceof ActionResultError && error.code !== 'UNEXPECTED_ERROR') failure = APPROVAL_FAILED;
        return failure;
      },
    });
    if (!outcome.ok) {
      if (outcome.reason === 'error') setRows((previous) => previous.map((item) => item.id === id ? { ...item, saveError: failure } : item));
      return false;
    }
    setRows((previous) => previous.filter((item) => item.id !== id));
    return true;
  }, [canReview, currentOrg, rows, run]);

  return (
    <PageLayout>
      <InnerPageHeader icon={<AutoFixHighIcon />} title="AI送信・要確認" />
      <PageBody maxWidth={false}>
        <RecordListFilterBar source="ai" canViewReports={canReview} />
        {target && <AppButton href="/app/ai-candidates" variant="text" intent="secondary" disabled={saving}>候補一覧に戻る</AppButton>}
        <Stack spacing={2}>
          {actionError && <Alert severity="error" action={needsActionRecovery(actionErrorCause) ? <RecoveryLogoutButton /> : undefined}>{actionError}</Alert>}
        <Alert severity="warning">
          原本と読み取り結果を照合し、必要な修正・交通費を確認してから承認してください。
        </Alert>
        <Typography component="h2" variant="h6" tabIndex={-1} ref={listHeading}>確認する記録</Typography>
        {canReview && limitReached && !loading && !loadError && (
          <Alert severity="info">
            直近の読み込みは表示上限の{CANDIDATE_LIST_LIMIT}件に達しました。古い候補が表示されていない場合があります。
          </Alert>
        )}
        {canReview && namesOmitted && !loading && !loadError && (
          <Alert severity="warning">氏名だけで区別できない利用者・スタッフは選択できません。別の人を選ばず、管理者に確認してください。</Alert>
        )}
        {target && !loading && !loadError && rows.length === 0 && (
          <Alert severity="info">指定した候補はこの事業所で確認できません。処理結果はMCPまたは提供記録一覧で確認してください。</Alert>
        )}
        {currentOrg && loadError && (
          <Alert
            severity="error"
            action={
              // Keep keyboard focus across a retry; retryLoad enforces aria-disabled.
              <AppButton size="small" variant="text" aria-disabled={loading} onClick={retryLoad}>再読み込み</AppButton>
            }
          >
            {loadError}
          </Alert>
        )}
        {!currentOrg ? <Alert severity="info">事業所を選択してください。</Alert> : loading ? (
          <Stack direction="row" alignItems="center" spacing={1} role="status">
            <CircularProgress size={20} aria-hidden="true" />
            <Typography variant="body2">
              {loadError ? 'AI取込候補を再読み込み中です。' : 'AI取込候補を読み込み中です。'}
            </Typography>
          </Stack>
        ) : loadError ? null : !canReview ? (
          <Alert severity="info">{rows.length > 0 ? `AIから送信済みの記録が ${rows.length}件${limitReached ? '以上' : ''}あります。管理者の確認をお待ちください。` : 'この事業所には確認待ちのAI送信がありません。'}</Alert>
        ) : (
          <AiImportReviewTable
            rows={rows.map(visibleReviewRow)}
            clients={clients}
            helpers={helpers}
            formTemplate={[]}
            templatesByClient={templatesByClient}
            onRowChange={handleRowChange}
            onSaveSelected={async () => {}}
            onApproveRow={handleApproveRow}
            workflow="review_submissions"
            saving={saving}
          />
        )}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
