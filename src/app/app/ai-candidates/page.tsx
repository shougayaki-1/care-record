'use client';

import { z } from 'zod';
import { ActionResultError, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { commitRecordChange } from '@/utils/recordFeedUpdates';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Alert, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useAsyncRecordAction } from '@/hooks/useAsyncRecordAction';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { supabase } from '@/lib/supabase';
import { approveAiCandidate } from '@/app/actions/aiCandidates';
import { DEFAULT_TEMPLATE, type FormItem } from '@/constants/formTemplates';
import { AiImportReviewTable, type ReviewRow } from '@/components/ui/AiImportReviewTable';
import { RawExtractionResponseSchema } from '@/lib/ai/mcpCandidateSchema';
import { normalizeExtraction } from '@/lib/ai/normalizeExtraction';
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

function reviewedInterval({ date, startAt, endAt }: ReviewRow) {
  const clock = z.iso.time({ precision: -1 });
  if (!z.iso.date().safeParse(date).success || !clock.safeParse(startAt).success
    || !clock.safeParse(endAt).success || startAt === endAt) {
    return null;
  }
  const start = new Date(`${date}T${startAt}:00+09:00`);
  const end = new Date(`${date}T${endAt}:00+09:00`);
  if (end < start) end.setUTCDate(end.getUTCDate() + 1);
  return { startAt: start.toISOString(), endAt: end.toISOString() };
}

export default function AiCandidatesPage() {
  const { currentOrg } = useWorkspace();
  const canReview = Boolean(currentOrg && checkManagementPermission(currentOrg.effectivePermissions, 'reports'));
  const { pending: saving, error: actionError, errorCause: actionErrorCause, run, isRunning } = useAsyncRecordAction(currentOrg?.id);
  const confirm = useConfirm();
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [limitReachedOrgId, setLimitReachedOrgId] = useState<string | null>(null);
  const limitReached = Boolean(currentOrg && limitReachedOrgId === currentOrg.id);
  const [clients, setClients] = useState<NamedId[]>([]);
  const [helpers, setHelpers] = useState<NamedId[]>([]);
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
      const [candidateResult, clientResult, helperResult] = await Promise.all([
        supabase.from('ai_import_candidates')
          .select('id, source_file_name, payload')
          .eq('organization_id', currentOrg.id)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .limit(CANDIDATE_LIST_LIMIT),
        supabase.from('clients').select('id, name').eq('organization_id', currentOrg.id).is('archived_at', null).order('name'),
        supabase.from('staffs').select('id, name').eq('organization_id', currentOrg.id).is('deleted_at', null).order('name'),
      ]);
      if (!active) return;
      if (candidateResult.error || clientResult.error || helperResult.error) {
        publishFailure('AI取込候補を読み込めませんでした。ログイン状態と事業所を確認してください。');
        return;
      }
      const clientRows = (clientResult.data ?? []) as NamedId[];
      const helperRows = (helperResult.data ?? []) as NamedId[];
      const { data: templateRows, error: templateError } = clientRows.length > 0
        ? await supabase.from('form_templates').select('client_id, schema').in('client_id', clientRows.map((client) => client.id))
        : { data: [], error: null };
      if (!active) return;
      if (templateError) {
        publishFailure('記録フォームを読み込めませんでした。');
        return;
      }
      const templates = Object.fromEntries((templateRows ?? []).filter((item) => Array.isArray(item.schema))
        .map((item) => [item.client_id, item.schema as FormItem[]]));
      setClients(clientRows);
      setHelpers(helperRows);
      setTemplatesByClient(templates);
      const nextRows: ReviewRow[] = ((candidateResult.data ?? []) as Candidate[]).map((candidate, index) => {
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
        const namedClient = clientRows.find((client) => client.name.normalize('NFKC').replace(/\s+/g, '') === raw.meta.client_name?.normalize('NFKC').replace(/\s+/g, ''));
        const result = normalizeExtraction(raw, namedClient ? templates[namedClient.id] ?? DEFAULT_TEMPLATE : DEFAULT_TEMPLATE, clientRows, helperRows);
        const matchedClient = clientRows.find((client) => client.id === result.meta.client_id_candidate)
          ?? clientRows.find((client) => client.name.normalize('NFKC').replace(/\s+/g, '') === result.meta.client_name?.normalize('NFKC').replace(/\s+/g, ''));
        const matchedHelper = helperRows.find((helper) => result.meta.helper_id_candidates.includes(helper.id))
          ?? helperRows.find((helper) => result.meta.helper_names.some((name) => helper.name.normalize('NFKC').replace(/\s+/g, '') === name.normalize('NFKC').replace(/\s+/g, '')));
        return {
          id: candidate.id, fileIndex: index, fileName: candidate.source_file_name || 'AIチャットのPDF',
          fileType: '', previewUrl: null, fileCount: 1, sourceKind: 'ai_chat', result,
          date: result.meta.date ?? '', startAt: result.meta.start_at ?? '', endAt: result.meta.end_at ?? '',
          travelTime: result.meta.travel_time_hours == null ? '' : String(result.meta.travel_time_hours),
          clientId: matchedClient?.id ?? null, helperId: matchedHelper?.id ?? null, status: 'pending' as const,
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
  }, [currentOrg, loadAttempt]);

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
      const contentChanged = Object.keys(changes).some((key) => key !== 'status');
      return { ...row, ...changes, saveError: undefined, ...(contentChanged ? { status: 'pending' as const } : {}) };
    }));
  }, [canReview, confirm, currentOrg, isRunning, run]);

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
        <Stack spacing={2}>
          {actionError && <Alert severity="error" action={needsActionRecovery(actionErrorCause) ? <RecoveryLogoutButton /> : undefined}>{actionError}</Alert>}
        <Alert severity="warning">
          職員がAIから送信した記録です。原本とAIの読み取り結果を照合し、必要な修正と交通費の確認を行ってから承認してください。
        </Alert>
        <Typography component="h2" variant="h6" tabIndex={-1} ref={listHeading}>AI取込候補一覧</Typography>
        {canReview && limitReached && !loading && !loadError && (
          <Alert severity="info">
            直近の読み込みは表示上限の{CANDIDATE_LIST_LIMIT}件に達しました。古い候補が表示されていない場合があります。
          </Alert>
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
            rows={rows}
            clients={clients}
            helpers={helpers}
            formTemplate={DEFAULT_TEMPLATE}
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
