import type { ReactNode } from 'react';
import { InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';

export type InitialSetupCaseKind = 'identity' | 'responsible' | 'office';
export type InitialSetupStage = 'review' | 'register' | 'designate';
export type InitialSetupDateRange = Readonly<{ from: string; until: string | null }>;

export type InitialSetupCaseSummary = Readonly<{
  kind: InitialSetupCaseKind;
  stage: InitialSetupStage;
  /** The admitted provider supplies only human-readable labels for this case. */
  employerLabel: string;
  officeLabel: string;
  subjectLabel: string;
  effectivePeriod: InitialSetupDateRange;
  coveredPeriod?: InitialSetupDateRange;
  deadlineAt?: string;
}>;

export type InitialSetupCaseOutcome = 'ready' | 'held' | 'denied' | 'confirmed' | 'registered' | 'forwarded' | 'designated' | 'unknown';

const heading = {
  identity: '雇用関係・本人確認の初期登録',
  responsible: '専用権限管理の初回責任者',
  office: '雇用主と事業所の対応を初期登録',
} satisfies Record<InitialSetupCaseKind, string>;

const deadline = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
});

const outcomeDetail = {
  held: { severity: 'warning', text: 'この案件の確認に必要な根拠が揃っていません。この画面からは進められません。' },
  denied: { severity: 'warning', text: '現在はこの案件を処理できません。担当者に確認してください。' },
  confirmed: { severity: 'success', text: '独立した確認を記録しました。まだ初期登録は行っていません。' },
  registered: { severity: 'success', text: '確認済みの初期設定を登録しました。これだけで運用は開始しません。' },
  forwarded: { severity: 'success', text: '確認済みの案件を登録しました。責任者の指定には、雇用主の決裁を受けた本人の確認が別途必要です。' },
  designated: { severity: 'success', text: '初回の責任者を指定しました。これだけで運用は開始しません。' },
  unknown: { severity: 'warning', text: '処理結果を確認できません。同じ操作を再送せず、担当者に確認してください。' },
} as const;

function SetupPeriod({ period }: Readonly<{ period: InitialSetupDateRange }>) {
  return <><time dateTime={period.from}>{period.from}</time> から
    {period.until ? <> <time dateTime={period.until}>{period.until}</time> の前日まで</> : '（終了日なし）'}</>;
}

export function InitialSetupCaseView({ outcome, summary, action, readOnlyReason }: Readonly<{
  outcome: InitialSetupCaseOutcome;
  summary?: InitialSetupCaseSummary;
  action?: ReactNode;
  readOnlyReason?: string;
}>) {
  const state = outcome === 'ready' && !summary ? 'held' : outcome;
  const notice = state !== 'ready' ? outcomeDetail[state] : null;
  return (
    <PageLayout component="main" sx={{ minHeight: '100dvh', height: 'auto' }}>
      <InnerPageHeader title="勤怠V2の初期設定" titleComponent="h1" />
      <PageBody maxWidth="sm">
        {notice ? (
          <Alert severity={notice.severity} role={notice.severity === 'success' ? 'status' : 'alert'}>{notice.text}</Alert>
        ) : summary && (
          <Stack spacing={2}>
            <SectionCard>
              <Stack spacing={2}>
                <Typography variant="h6" component="h2">{heading[summary.kind]}</Typography>
                <Typography color="text.secondary">
                  {summary.stage === 'review'
                    ? '雇用主の指定と対象の根拠を、登録担当者とは別の人が確認します。'
                    : summary.stage === 'designate'
                      ? '雇用主の決裁を受けた本人が、対象と期間を確認し、最初の権限管理責任者を指定します。'
                      : '別の人が確認した内容を、登録担当者が照合して初期設定として登録します。'}
                </Typography>
                <Box component="dl" sx={{
                  display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'auto minmax(0, 1fr)' },
                  columnGap: 2, rowGap: { xs: 0.5, sm: 1 }, m: 0,
                  '& dd': { m: 0, mb: { xs: 1, sm: 0 }, overflowWrap: 'anywhere' },
                }}>
                  <Typography component="dt" color="text.secondary">雇用主</Typography>
                  <Typography component="dd">{summary.employerLabel}</Typography>
                  <Typography component="dt" color="text.secondary">事業所</Typography>
                  <Typography component="dd">{summary.officeLabel}</Typography>
                  <Typography component="dt" color="text.secondary">確認する対象</Typography>
                  <Typography component="dd">{summary.subjectLabel}</Typography>
                  <Typography component="dt" color="text.secondary">適用期間（日本時間）</Typography>
                  <Typography component="dd"><SetupPeriod period={summary.effectivePeriod} /></Typography>
                  {summary.coveredPeriod && <>
                    <Typography component="dt" color="text.secondary">管理の対象期間（日本時間）</Typography>
                    <Typography component="dd"><SetupPeriod period={summary.coveredPeriod} /></Typography>
                  </>}
                  {summary.deadlineAt && <>
                    <Typography component="dt" color="text.secondary">確認の期限（日本時間）</Typography>
                    <Typography component="dd">
                      <time dateTime={summary.deadlineAt}>{deadline.format(new Date(summary.deadlineAt))}</time>
                    </Typography>
                  </>}
                </Box>
                <Typography variant="body2" color="text.secondary">
                  この画面で既存の業務データを変更したり、通常運用を始めたりすることはできません。
                  {summary.stage === 'designate' ? '責任者への指定は、ほかの操作の許可を付与するものではありません。' : ''}
                </Typography>
              </Stack>
            </SectionCard>
            {action ?? <Alert severity="info">{readOnlyReason ?? 'この案件は内容の確認のみ行えます。現在は実行できません。'}</Alert>}
          </Stack>
        )}
      </PageBody>
    </PageLayout>
  );
}
