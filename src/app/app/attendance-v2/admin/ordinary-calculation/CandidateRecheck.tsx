'use client';

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from 'react';
import { AppButton } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { readActionResult } from '@/utils/actionResult';
import type { CandidateRecheckAction, CandidateStatus } from './candidateRecheckServer';
import { heldReasons } from './candidateReasons';

const amountStates = {
  held: '支給額の算定は保留中です。詳細で根拠を確認してください。',
  candidate: '支給額候補を確認できます。',
  comparison: '外部算定元が選択されています。内部の支給額候補は比較用です。',
};

function Result({ result }: Readonly<{ result: CandidateStatus }>) {
  const { periodStart, time, amount } = result;
  return <Stack spacing={1.5}>
    <Typography component="h2" variant="subtitle1">{periodStart.slice(0, 7)} の照合結果（日本時間）</Typography>
    {time && <>
      {time.reason
        ? <Alert severity="warning">時間の算定は保留中です。{heldReasons[time.reason]}</Alert>
        : <Typography>時間候補を確認できます。</Typography>}
      <AppButton href={time.href} variant="outlined" sx={{ minHeight: 44 }}>時間の詳細を開く</AppButton>
    </>}
    {amount && <>
      <Typography>{amountStates[amount.state]}</Typography>
      {amount.shortfall && <Alert severity="warning">支給額候補に不足の可能性があります。詳細で内訳を確認してください。</Alert>}
      <AppButton href={amount.href} variant="outlined" sx={{ minHeight: 44 }}>支給額の詳細を開く</AppButton>
    </>}
    <Typography variant="body2">照合時に確認できた候補だけを表示しています。詳細を開くと最新の状態を読み直します。確定・発行・支払の状況は示していません。</Typography>
  </Stack>;
}

// Replace the old measurements and links as soon as a fresh check starts.
export function CandidateRecheck({ recheckAction, children }: Readonly<{
  recheckAction?: CandidateRecheckAction;
  children: ReactNode;
}>) {
  const [result, run, pending] = useActionState<CandidateStatus | 'initial' | null, void>(async () => {
    try { return recheckAction ? await readActionResult(recheckAction()) : null; } catch { return null; }
  }, 'initial');
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pending && result !== 'initial') summary.current?.focus();
  }, [pending, result]);
  if (!recheckAction) return children;
  return <>
    {!pending && result === 'initial' && children}
    <Stack spacing={1.5} sx={{ overflowWrap: 'anywhere' }}>
      {pending ? <Typography role="status">現在の権限と算定根拠を確認しています。</Typography>
        : result === 'initial' ? <Typography variant="body2">訂正や承認の後は、同じ案件の候補を読み直せます。締めや確定の操作は行いません。</Typography>
        : <Stack tabIndex={-1} ref={summary} role="status">
          {result ? <Result result={result} /> : <Alert severity="warning">
            現在の候補を確認できません。作業先と権限を確認してから、担当一覧で案件を開き直してください。
          </Alert>}
        </Stack>}
      <AppButton loading={pending} onClick={() => startTransition(run)} sx={{ minHeight: 44 }}>候補を再照合</AppButton>
    </Stack>
  </>;
}
