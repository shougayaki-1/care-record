import { notFound, redirect } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection, SwitchField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { applyRateProposals, readRateProposals } from './rateReview';

export const dynamic = 'force-dynamic';
const path = '/app/attendance-v2/settings/rates';
const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' });

export default async function RateProposalPage({ searchParams }: { searchParams: Promise<{ review?: string }> }) {
  const rows = await readRateProposals().catch(() => null);
  if (!rows) notFound();
  const eligible = rows.filter(r => r.canApply).map(({ resource, settingsVersion, pin }) => ({ resource, settingsVersion, pin }));
  async function apply(form: FormData) {
    'use server';
    const ids = form.getAll('selected');
    const batch = eligible.filter(item => ids.includes(item.resource));
    const ok = ids.length === batch.length && await applyRateProposals(batch).catch(() => false);
    redirect(ok ? path : path + '?review=1');
  }
  return (
    <PageLayout><PageBody maxWidth={760}>
      <PageHeader title="基本時給の改定案" description="規程と現行設定を照合し、合成勤務の金額を試算します。給与の確定や支給は行いません。" />
      <Stack component="form" action={apply} spacing={2}>
        {(await searchParams).review === '1' && <Alert severity="warning">反映結果を確認できません。最新の設定と許可を確認してから選び直してください。</Alert>}
        {rows.length === 0 && <Typography role="status">現在確認できる改定案はありません。</Typography>}
        {rows.map(r => <PageSection key={r.resource}>
          <Stack spacing={1} sx={{ overflowWrap: 'anywhere' }}>
            <Typography variant="h6" component="h2">条項 {r.clause}　資料版 {r.documentRevision}</Typography>
            <Typography variant="body2">事業所ID　{r.office}　規程ID　{r.document}</Typography>
            <Typography>適用開始 {r.effectiveOn}　終了日（当日を含まず） {r.until}</Typography>
            <Typography>現行 {yen.format(r.currentYen)}（設定版 {r.settingsVersion}）</Typography>
            {r.proposedYen !== null && r.trialYen !== null && <Typography>提案 {yen.format(r.proposedYen)}　{r.sampleHours}時間の試算 {yen.format(r.trialYen)}</Typography>}
            {r.status === 'clarify' && <Alert severity="warning">この条項の基本時給は何円ですか。金額を一つに特定できる資料を確認してください。</Alert>}
            {r.status === 'reconfirm' && <Alert severity="warning">設定が変更されました。現行額との差を確認し、新しい設定版に対する改定案を用意してください。</Alert>}
            {r.canApply && <SwitchField name="selected" value={r.resource} label="この事業所の改定案を反映対象にする" />}
          </Stack>
        </PageSection>)}
        {eligible.length > 0 && <>
          <Typography variant="body2">1事業所につき1案、最大20件まで選択できます。すべての内容を確認してから反映してください。</Typography>
          <AppButton type="submit">選択した基本時給を承認して反映</AppButton>
        </>}
        <AppButton variant="text" href="/app/attendance-v2">勤怠に戻る</AppButton>
      </Stack>
    </PageBody></PageLayout>
  );
}
