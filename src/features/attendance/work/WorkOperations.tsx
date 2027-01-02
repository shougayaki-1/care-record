'use client';

import { useRef, useState } from 'react';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { AppButton } from '@/components/ui';
import { findWorkReceipts, saveWork, type WorkOutcome } from '@/app/actions/attendanceWork';
import { refreshRecordFeeds } from '@/utils/recordFeedUpdates';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import type { WorkEvent, WorkMutation } from './contract';
import { workReason } from './format';
import { workReceiptCoordinate,type ReceiptCoordinate } from './receiptCoordinate';
import { ReceiptCoordinateView } from './ReceiptCoordinateView';

type Job = { label: string; mutation: WorkMutation; eventKind?:WorkEvent['kind'] };
type Row = { label: string; request: string; outcome: WorkOutcome; receipt?:ReceiptCoordinate };
export type WorkOperations = ReturnType<typeof useWorkOperations>;

function describe(outcome: WorkOutcome) {
  switch (outcome.status) {
    case 'applied': return outcome.state === 'pending' ? '申請しました' : '反映済み';
    case 'already': return '処理済み';
    case 'stale': return '更新あり。再読した結果を確認してください。';
    case 'held': return '保留　' + workReason(outcome.reason);
    case 'invalid': return '入力内容を確認してください。';
    case 'unsent': return '未送信';
    case 'unknown': return '結果が確認できません。再送せず、結果を確認してください。';
    case 'denied': return 'この操作を行う権限がありません。';
  }
}

const succeeded = (row: Row) => row.outcome.status === 'applied' || row.outcome.status === 'already';

export function useWorkOperations(org: string) {
  const [error,setError] = useState<string|null>(null);
  const [results, setResults] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const unknown = results.some(row => row.outcome.status === 'unknown');

  async function reconcile(rows: Row[]) {
    const pending = rows.filter(row => row.outcome.status === 'unknown');
    if (!pending.length) return rows;
    const found = await findWorkReceipts(org, pending.map(r => r.request)).catch(() => null);
    if (!found?.ok) return rows;
    const ids = new Set(found.data.map(r => r.request));
    return rows.map(r => ids.has(r.request) ? {...r, outcome: {status: 'already'} as const} : r);
  }

  async function run(jobs: Job[]) {
    if (lock.current || unknown || !jobs.length || jobs.length > 100) return false;
    const session = captureWorkspaceSession();
    lock.current = true;
    setBusy(true);
    try {
      setError(null);
      const result = await saveWork(org, jobs.map(j => j.mutation)).catch(() => null);
      if (session.aborted) return false;
      if (result && !result.ok && result.error.code !== 'UNEXPECTED_ERROR') {
        setResults([]);
        setError(result.error.message);
        return false;
      }
      const rows = await reconcile(jobs.map((job, i) => ({
        label: job.label, request: job.mutation.request, receipt:workReceiptCoordinate(org,job.mutation,job.eventKind),
        outcome: result?.ok ? result.data[i] : {status:'unknown'},
      })));
      if (session.aborted) return false;
      setResults(rows);
      const ok = rows.every(succeeded);
      await refreshRecordFeeds(org, session);
      return ok;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function check() {
    if (lock.current) return;
    const session = captureWorkspaceSession();
    lock.current = true;
    setBusy(true);
    try {
      const rows = await reconcile(results);
      if (!session.aborted) {
        setResults(rows);
        await refreshRecordFeeds(org, session);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return {run, check, busy, unknown, results, error, disabled: busy || unknown};
}

export function WorkNotice({ operations }: {operations: WorkOperations}) {
  const {results, busy, unknown, check, error} = operations;
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!results.length) return null;
  // Keep the receipt in document flow. A floating notice can cover the
  // next action at the bottom of a small screen after a list shrinks.
  if (results.length===1 && succeeded(results[0])) return <Stack spacing={0.5}><Typography role="status">
    {results[0].label}　{describe(results[0].outcome)}
  </Typography>{results[0].receipt&&<ReceiptCoordinateView receipt={results[0].receipt}/>}</Stack>;
  const summary = <Stack spacing={1}>
    <Typography fontWeight={500}>処理結果　{results.filter(succeeded).length} / {results.length}件反映</Typography>
    <BoxedRows rows={results} />
    {unknown && <AppButton onClick={() => void check()} loading={busy}>結果を再確認</AppButton>}
  </Stack>;
  return results.every(succeeded) ? <Stack role="status">{summary}</Stack> : <Alert severity="warning">{summary}</Alert>;
}

function BoxedRows({rows}: {rows: Row[]}) {
  return <Stack tabIndex={0} role="group" aria-label="対象ごとの処理結果" sx={{maxHeight: 250, overflow: 'auto', overflowWrap: 'anywhere'}}>
    {rows.map(r => <Stack key={r.request}><Typography variant="body2">{r.label}　{describe(r.outcome)}</Typography>
      {r.receipt&&(succeeded(r)||r.outcome.status==='unknown')&&<ReceiptCoordinateView receipt={r.receipt}/>}</Stack>)}
  </Stack>;
}
