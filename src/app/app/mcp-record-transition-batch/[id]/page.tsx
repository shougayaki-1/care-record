'use client';
import { use, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Alert, Box, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, PageBody, PageLayout } from '@/components/ui';
import { confirmMcpReportTransitionBatch, getMcpReportTransitionBatchReview } from '@/app/actions/mcpReportTransitionBatch';
import { ActionResultError, readActionResult } from '@/utils/actionResult';
async function readReview(id: string) { return readActionResult(getMcpReportTransitionBatchReview(id)); }
async function confirm(id: string) { return readActionResult(confirmMcpReportTransitionBatch(id)); }
type Review = Awaited<ReturnType<typeof readReview>>;
type Pending = Extract<Review, { status: 'confirmation_required' }>;
type State =
  | { phase: 'reading' | 'unavailable'; original?: Pending }
  | { phase: 'ready' | 'saving' | 'unknown'; original: Pending; rechecked?: boolean }
  | { phase: 'done'; count: number; replayed: boolean }
  | { phase: 'blocked'; message: string };

function reviewState(id: string, review: Review, original?: Pending): State {
  if (review.status === 'completed') {
    if (original && (original.count !== review.count || original.items.some((item, index) => {
      const result = review.items[index];
      return result?.report_id !== item.references.report.id ||
        result.status !== (item.transition === 'approve' ? 'approved' : 'remanded');
    }))) return { phase: 'unavailable', original };
    return { phase: 'done', count: review.count, replayed: review.replayed };
  }
  if (review.status !== 'confirmation_required') {
    const reason = review.status === 'expired' ? '確認期限が切れた' : '対象が変更された';
    return { phase: 'blocked', message: reason + 'ため、全件を処理できません。新しい案を作成してください。' };
  }
  // Both snapshots come from the same ordered, schema-parsed review RPC.
  if (review.batch_id !== id || (original && JSON.stringify(review) !== JSON.stringify(original))) {
    return { phase: 'blocked', message: '確認した案と内容が一致しません。新しい案を作成してください。' };
  }
  return { phase: 'ready', original: review, rechecked: Boolean(original) };
}

const dateTime = (value: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'full', timeStyle: 'short' }).format(new Date(value));
function Content({ id }: { id: string }) {
  const [state, setState] = useState<State>({ phase: 'reading' });
  const lookup = useRef<HTMLButtonElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.phase !== 'reading') {
      if (state.phase === 'unknown' || state.phase === 'unavailable') lookup.current?.focus();
      else notice.current?.focus();
      return;
    }
    let active = true;
    void readReview(id).then(value => {
      if (active) setState(reviewState(id, value, state.original));
    }).catch(() => {
      if (active) setState({ phase: 'unavailable', original: state.original });
    });
    return () => { active = false; };
  }, [id, state]);

  async function save() {
    if (state.phase !== 'ready') return;
    const { original } = state;
    setState({ phase: 'saving', original });
    try {
      setState(reviewState(id, await confirm(id), original));
    } catch (error) {
      if (error instanceof ActionResultError && error.code === 'VERSION_CONFLICT') {
        setState({ phase: 'blocked', message: error.message });
      } else if (error instanceof ActionResultError && error.code === 'VALIDATION_ERROR') {
        setState({ phase: 'blocked', message: '確認する案が不正です。新しい案を作成してください。' });
      } else {
        setState({ phase: 'unknown', original });
      }
    }
  }
  const pending = state.phase === 'ready' || state.phase === 'saving' ? state.original : null;
  const saving = state.phase === 'saving';
  return <PageLayout><PageBody><Stack spacing={2}>
    <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>AIからの一括承認・差戻し案を確認</Typography>
    {state.phase === 'reading' && <Box role="status"><CircularProgress size={16} /> {state.original ? '処理結果を確認中です。' : '案を読み込み中です。'}</Box>}
    {state.phase === 'done' && <Alert ref={notice} tabIndex={-1} severity="success" role="status">
      {state.count}件{state.replayed ? 'は処理済みです。' : 'を処理しました。'}
    </Alert>}
    {state.phase === 'blocked' && <Alert ref={notice} tabIndex={-1} severity="warning">{state.message}</Alert>}
    {(state.phase === 'unknown' || state.phase === 'unavailable') && <>
      <Alert id="batch-notice" severity="warning">
        {state.phase === 'unknown'
          ? '処理が完了したか分かりません。再送せず、処理結果を確認してください。'
          : state.original
            ? '処理結果を確認できませんでした。再送せず、もう一度結果を確認してください。確認できない場合は事業所の管理者にご相談ください。'
            : '案を読み込めませんでした。再度読み込めない場合は事業所の管理者にご相談ください。'}
      </Alert>
      <AppButton ref={lookup} aria-describedby="batch-notice" onClick={() => setState({ phase: 'reading', original: state.original })}>
        {state.original ? '処理結果を確認' : '案を再読み込み'}
      </AppButton>
    </>}
    {pending && <>
      {state.phase === 'ready' && state.rechecked && <Alert ref={notice} tabIndex={-1} severity="info" role="status">
        この案は未処理です。内容をもう一度確認してから処理してください。
      </Alert>}
      <Typography>対象: {pending.count}件。いずれかの対象に問題がある場合は全件を処理しません。</Typography>
      <Typography>確認期限: {dateTime(pending.expires_at)}（日本時間）</Typography>
      {pending.items.map(item => <Box key={item.references.report.id} component="section" sx={{ p: 2 }}>
        <Typography>事業所: {item.references.organization.name} ／ 利用者: {item.references.client.name}</Typography>
        <Typography>記録日: {item.references.report.service_date ?? '未設定'}</Typography><details><summary>記録の識別情報</summary><Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>記録ID: {item.references.report.id} ／ 版: {item.expected_version}</Typography></details>
        <Typography>開始: {item.references.report.start_at ? dateTime(item.references.report.start_at) : '未設定'} ／ 終了: {item.references.report.end_at ? dateTime(item.references.report.end_at) : '未設定'}（日本時間）</Typography>
        <Typography>現在の状態: {item.references.report.status === 'approved' ? '承認済み' : item.references.report.status === 'pending' ? '承認待ち' : '差戻し'} ／ 操作: {item.transition === 'approve' ? '承認' : '差戻し'}</Typography>
        {item.reason && <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>差戻し理由: {item.reason}</Typography>}
        <AppButton component={Link} href={`/app/record/${item.references.client.id}?reportId=${item.references.report.id}`} variant="outlined">対象記録を確認</AppButton>
      </Box>)}
      <AppButton loading={saving} onClick={() => void save()}>
        {saving ? '処理中です。' : `表示した${pending.count}件を確認して処理`}
      </AppButton>
    </>}
    <AppButton component={Link} href="/app" variant="outlined">ホームへ戻る</AppButton>
  </Stack></PageBody></PageLayout>;
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <Content key={id} id={id} />; }
