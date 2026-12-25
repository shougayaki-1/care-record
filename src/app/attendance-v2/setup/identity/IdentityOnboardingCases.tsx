'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { InitialSetupCaseView, type InitialSetupCaseOutcome } from '../InitialSetupCaseView';
import type { IdentityOnboardingCaseListView, IdentityOnboardingDetailView, StartOnboardingOutcome } from './identityOnboardingWeb';

const expiration = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' });
const role = { registrar: '登録担当者', reviewer: '独立確認者', signer: '雇用主側の署名者' } as const;

type StartAction = (previous: StartOnboardingOutcome, data: FormData) => Promise<StartOnboardingOutcome>;
export type IdentityCaseAction = (previous: InitialSetupCaseOutcome, data: FormData) => Promise<InitialSetupCaseOutcome>;

function StartCaseCard({ candidate, start }: Readonly<{ candidate: IdentityOnboardingCaseListView; start: StartAction }>) {
  const [state, submit, pending] = useActionState<StartOnboardingOutcome, FormData>(async (previous, data) => {
    if (previous !== 'ready') return previous;
    try { return await start(previous, data); }
    catch { return 'unknown'; }
  }, 'ready');
  if (state !== 'ready') {
    return state === 'prepared'
      ? <Alert severity="success" role="status">確認案件を開始しました。初期登録はまだ行っていません。</Alert>
      : <Alert severity="warning">{state === 'denied' ? 'この案件を開始できません。' : '処理結果を確認できません。同じ操作を再送しないでください。'}</Alert>;
  }
  return <ListedCase candidate={candidate}>
    <Box component="form" action={submit}>
      <input type="hidden" name="confirm" value="start-identity-case" />
      <AppButton type="submit" loading={pending}>この確認票の確認を開始</AppButton>
    </Box>
  </ListedCase>;
}

function ListedCase({ candidate, children }: Readonly<{ candidate: IdentityOnboardingCaseListView; children?: React.ReactNode }>) {
  return <SectionCard>
    <Stack spacing={1.25} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
      <Typography variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>確認票：{candidate.caseCode}</Typography>
      <Typography color="text.secondary">
        確認の期限（日本時間）：<time dateTime={candidate.expiresAt}>{expiration.format(new Date(candidate.expiresAt))}</time>
      </Typography>
      {children}
    </Stack>
  </SectionCard>;
}

export function IdentityOnboardingCaseList({ cases }: Readonly<{
  cases: readonly Readonly<{ candidate: IdentityOnboardingCaseListView; startAction?: StartAction }>[];
}>) {
  return <PageLayout component="main" sx={{ minHeight: '100dvh', height: 'auto' }}>
    <InnerPageHeader title="勤怠V2の本人・雇用関係 初期設定" titleComponent="h1" />
    <PageBody maxWidth="sm">
      <Stack spacing={2}>
        <Typography color="text.secondary">手元の承認済みの確認票と、ここに表示されるコードを照合してください。この画面で新たな本人確認の根拠を入力することはできません。</Typography>
        {cases.map(({ candidate, startAction }) => candidate.state === 'start' && startAction
          ? <StartCaseCard key={candidate.caseCode} candidate={candidate} start={startAction} />
          : <ListedCase key={candidate.caseCode} candidate={candidate}>
            {candidate.href ? <AppButton href={candidate.href} variant="outlined" intent="secondary">
              {candidate.state === 'review' ? '独立確認へ' : '確認済みの登録へ'}
            </AppButton> : <Typography color="text.secondary">別担当者の確認待ちです。</Typography>}
          </ListedCase>)}
      </Stack>
    </PageBody>
  </PageLayout>;
}

function DetailLayout({ view, action }: Readonly<{ view: IdentityOnboardingDetailView; action: React.ReactNode }>) {
  return <PageLayout component="main" sx={{ minHeight: '100dvh', height: 'auto' }}>
    <InnerPageHeader title="勤怠V2の本人・雇用関係 初期設定" titleComponent="h1" />
    <PageBody maxWidth="sm">
      <Stack spacing={2}>
        <SectionCard>
          <Stack spacing={1.5}>
            <Typography variant="h6" component="h2">確認票：{view.caseCode}</Typography>
            <Typography color="text.secondary">
              {view.purpose === 'review'
                ? '登録担当者とは別の人が、保護された確認票と表示中の日付を照合して確認します。'
                : '別の人による確認が済んでいます。手元の確認票と画面の範囲を照合して、初期登録します。'}
            </Typography>
            <Box component="dl" sx={{ m: 0, '& dd': { ml: 0, mb: 1 } }}>
              {view.periods.map(period => <Box key={period.role}>
                <Typography component="dt" color="text.secondary">{role[period.role]}の適用期間</Typography>
                <Typography component="dd">
                  <time dateTime={period.from}>{period.from}</time> から
                  {period.until ? <> <time dateTime={period.until}>{period.until}</time> の前日まで</> : '（終了日なし）'}
                </Typography>
              </Box>)}
              <Typography component="dt" color="text.secondary">設定の終了日（含まない）</Typography>
              <Typography component="dd"><time dateTime={view.issuerValidUntil}>{view.issuerValidUntil}</time></Typography>
              <Typography component="dt" color="text.secondary">確認の期限（日本時間）</Typography>
              <Typography component="dd"><time dateTime={view.expiresAt}>{expiration.format(new Date(view.expiresAt))}</time></Typography>
            </Box>
          </Stack>
        </SectionCard>
        {action}
      </Stack>
    </PageBody>
  </PageLayout>;
}

function SubmitIdentityDetail({ view, confirmAction }: Readonly<{ view: IdentityOnboardingDetailView; confirmAction: IdentityCaseAction }>) {
  const [state, submit, pending] = useActionState<InitialSetupCaseOutcome, FormData>(async (previous, data) => {
    if (previous !== 'ready') return previous;
    try { return await confirmAction(previous, data); }
    catch { return 'unknown'; }
  }, 'ready');
  if (state !== 'ready') return <InitialSetupCaseView outcome={state} />;
  return <DetailLayout view={view} action={
    <Box component="form" action={submit}>
      <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
        <input type="hidden" name="confirm" value={view.purpose === 'review' ? 'confirm-identity-case-review' : 'register-identity-case'} />
        <AppTextField label="現在のパスワード" name="password" type="password" autoComplete="current-password" required disabled={pending}
          slotProps={{ htmlInput: { maxLength: 1024 } }} />
        <AppButton type="submit" loading={pending}>
          {view.purpose === 'review' ? '本人確認して独立確認を記録' : '本人確認して初期設定を登録'}
        </AppButton>
      </Stack>
    </Box>
  } />;
}

export function IdentityOnboardingCaseDetail({ view, confirmAction }: Readonly<{
  view: IdentityOnboardingDetailView;
  confirmAction?: IdentityCaseAction;
}>) {
  return confirmAction ? <SubmitIdentityDetail view={view} confirmAction={confirmAction} />
    : <DetailLayout view={view} action={<Alert severity="info">この案件に使える本人確認方法がありません。内容の確認のみ行えます。</Alert>} />;
}
