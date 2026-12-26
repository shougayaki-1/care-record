'use client';

import Link from 'next/link';
import { useActionState, type ReactNode } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { ConfirmOutcome, PrepareOutcome, StageReceipt, View } from './additionalIdentityWeb';

const stages = { sign: '雇用主側の署名', review: '独立確認' } as const;
type ConfirmAction = (last: ConfirmOutcome, data: FormData) => Promise<ConfirmOutcome>;
type PrepareAction = (last: PrepareOutcome, data: FormData) => Promise<PrepareOutcome>;

function Layout({ title, children }: { title: string; children: ReactNode }) {
  return <PageLayout>
    <InnerPageHeader title={title} titleComponent="h1" />
    <PageBody maxWidth="sm"><Stack spacing={2}>{children}</Stack></PageBody>
  </PageLayout>;
}

function Recorded({ view, readback = false }: { view: View; readback?: boolean }) {
  return <Alert severity={readback ? 'info' : 'success'} role="status">
    {readback && '現在の記録状況です。今回の操作で記録されたかは確認できません。'}{
    view.stage === 'sign' ? '雇用主側の署名は記録済みです。独立確認と本人情報への反映は別の操作です。'
      : view.operation === 'reuse' ? '既存の本人情報を引き継ぐ確認は記録済みです。本人の新規登録や専用権限の付与は行いません。'
        : '独立確認は記録済みです。本人情報の反映は、別の担当者が行います。'
  }</Alert>;
}

type ReceiptAction = () => Promise<StageReceipt>;

function StageReadback({ view, read }: { view: View; read: ReceiptAction }) {
  const [receipt, check, pending] = useActionState<StageReceipt | 'idle', FormData>(async () => {
    try { return await read(); } catch { return 'unverified'; }
  }, 'idle');
  if (receipt === 'recorded') return <Recorded view={view} readback />;
  return <Stack spacing={1.5}>
    <Alert severity="warning">
      {receipt === 'idle'
        ? '記録結果を確認できません。同じ操作を再送せず、この案件の記録状況を確認してください。'
        : 'この案件の記録を確認できません。未記録とは限りません。再送せず、保全担当に確認してください。'}
    </Alert>
    <Box component="form" action={check}>
      <AppButton type="submit" variant="outlined" loading={pending} sx={{ minHeight: 44 }}>
        {stages[view.stage]}の記録状況を確認
      </AppButton>
    </Box>
  </Stack>;
}

function StageForm({ view, action, read }: { view: View; action: ConfirmAction; read: ReceiptAction }) {
  const [state, submit, pending] = useActionState<ConfirmOutcome, FormData>(async (last, data) => {
    if (last !== 'idle') return last;
    try { return await action(last, data); }
    catch { return 'unknown'; }
  }, 'idle');
  if (state === 'confirmed') return <Recorded view={view} />;
  if (state === 'unknown') return <StageReadback view={view} read={read} />;
  if (state === 'unavailable') return <Alert severity="warning">
    この操作は利用できません。保全担当に割り当てと有効期限を確認してください。
  </Alert>;
  return <>
    <StageDetails view={view} />
    <Box component="form" action={submit} sx={{ minWidth: 0 }}>
      <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
        <input type="hidden" name="intent" value="confirm-case" />
        <AppTextField name="password" label="現在のパスワード" type="password" autoComplete="current-password"
          required disabled={pending} slotProps={{ htmlInput: { maxLength: 1024 } }} />
        <AppButton type="submit" loading={pending}>本人確認して{stages[view.stage]}を記録</AppButton>
      </Stack>
    </Box>
  </>;
}

function StageDetails({ view }: { view: View }) {
  return (
    <SectionCard><Stack spacing={2}>
      <Typography variant="h6" component="h2">{stages[view.stage]}</Typography>
      <Typography variant="body2" color="text.secondary">
        保全担当から受け取った本人確認資料と照合してください。同名の職員を区別できない場合や、内容が一致しない場合は進めないでください。
      </Typography>
      <Box component="dl" sx={{
        display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'auto minmax(0, 1fr)' },
        columnGap: 2, rowGap: { xs: 0.5, sm: 1 }, m: 0,
        '& dd': { m: 0, mb: { xs: 1, sm: 0 }, overflowWrap: 'anywhere' },
      }}>
        <Typography component="dt" color="text.secondary">名簿の職員</Typography>
        <Typography component="dd">{view.legacyStaffDisplay}</Typography>
        <Typography component="dt" color="text.secondary">適用期間（日本時間）</Typography>
        <Typography component="dd">
          <time dateTime={view.effectiveFrom}>{view.effectiveFrom}</time> から{' '}
          <time dateTime={view.effectiveUntil}>{view.effectiveUntil}</time> の前日まで
        </Typography>
        <Typography component="dt" color="text.secondary">照合後の扱い</Typography>
        <Typography component="dd">{view.operation === 'register' ? '新しい本人紐付けの候補' : '既存の本人情報を引き継ぐ'}</Typography>
      </Box>
      <Typography variant="body2" color="text.secondary">この画面は署名・確認の記録に限られます。勤怠や給与、専用権限は変更しません。</Typography>
    </Stack></SectionCard>
  );
}

export function IdentityStagePanel({ view, confirmAction, readReceiptAction }: {
  view: View; confirmAction?: ConfirmAction; readReceiptAction?: ReceiptAction;
}) {
  return <Layout title="勤怠V2：追加職員の本人確認">
    {view.state === 'ready' && confirmAction && readReceiptAction
      ? <StageForm view={view} action={confirmAction} read={readReceiptAction} />
      : <>
        <StageDetails view={view} />
        {view.state === 'confirmed' ? <Recorded view={view} />
          : <Alert severity="info">このアカウントではパスワードによる本人確認を行えません。内容の確認のみ行えます。</Alert>}
      </>}
  </Layout>;
}

export function IdentityPreparePanel({ prepareAction }: { prepareAction: PrepareAction }) {
  const [state, submit, pending] = useActionState<PrepareOutcome, FormData>(async (last, data) => {
    if (last.state !== 'idle') return last;
    try { return await prepareAction(last, data); }
    catch { return { state: 'unknown' }; }
  }, { state: 'idle' });

  return <Layout title="勤怠V2：追加職員の本人確認を準備">
    <SectionCard><Stack spacing={2}>
      <Typography variant="h6" component="h2">雇用主側の署名者専用</Typography>
      {state.state === 'prepared' ? <Alert severity="success" role="status">
        署名の準備ができました。まだ署名や本人情報の登録はしていません。{' '}
        <Link prefetch={false} href={`/app/attendance-v2/admin/identity/additional/sign/${state.caseId}`}>署名画面を開く</Link>
      </Alert> : state.state === 'unknown' ? <Alert severity="warning">
        準備結果を確認できません。同じ参照を再送せず、保全担当に現在の状態を確認してください。
      </Alert> : state.state === 'unavailable' ? <Alert severity="warning">
        準備できませんでした。選択中の事業所と割り当て、有効期限を保全担当に確認してください。
      </Alert> : <>
        <Typography variant="body2" color="text.secondary">
          保全担当から自分に渡された受付番号と版番号だけを入力します。氏名や本人確認資料を貼り付けないでください。
        </Typography>
        <Box component="form" action={submit} sx={{ minWidth: 0 }}>
          <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
            <input type="hidden" name="intent" value="prepare-case" />
            <AppTextField name="sourceId" label="受付番号" required disabled={pending} autoComplete="off"
              slotProps={{ htmlInput: { maxLength: 36, spellCheck: false } }} />
            <AppTextField name="sourceVersion" label="版番号" required disabled={pending} autoComplete="off"
              slotProps={{ htmlInput: { maxLength: 16, inputMode: 'numeric' } }} />
            <AppButton type="submit" loading={pending}>署名の準備をする</AppButton>
          </Stack>
        </Box>
      </>}
    </Stack></SectionCard>
  </Layout>;
}
