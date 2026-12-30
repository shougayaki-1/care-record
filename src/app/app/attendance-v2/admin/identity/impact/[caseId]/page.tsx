import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { impactPorts } from '../impactPorts';
import { readImpact, referImpact, kindLabel, stageLabel, decisionLabel, type ImpactOutcome } from '../impactWeb';
import { ReferImpact } from './ReferImpact';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ImpactPage({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  if (!impactPorts.permitted()) notFound();
  const result = await readImpact(impactPorts, (await params).caseId);
  if (!result || !impactPorts.permitted()) notFound();
  const { ticket, binding } = result;
  async function action(prior: ImpactOutcome, form: FormData) {
    'use server';
    return referImpact(impactPorts, binding, prior, form);
  }
  return <PageLayout><PageBody maxWidth={800}>
    <PageHeader title="本人情報の紐付けに伴う再審査" />
    <Stack spacing={2}>
      <PageSection component="section">
        <Typography component="h2" variant="h6">影響期間と記録</Typography>
        <Typography>{ticket.from} から {ticket.until ? ticket.until + ' の前日まで' : '終了日未定'}</Typography>
        <Alert severity="info">当時の承認者と公開履歴を保存します。取得済みの資料は回収できないため、開示先を別途確認してください。</Alert>
        {!ticket.items.length && <Typography>この事業所と期間に一致する履歴はありません。</Typography>}
        <Stack component="ol" spacing={1.5} sx={{ pl: 3 }}>
          {ticket.items.map((row, i) => <li key={i}>
            <Typography variant="subtitle2">{row.actedOn}　{kindLabel[row.kind]}の{stageLabel[row.stage]}</Typography>
            <Typography>対象は{row.from} から {row.until} の前日まで</Typography>
            <Typography variant="body2">
              {row.subject && row.operator ? '本人分・操作分' : row.subject ? '本人分' : '操作分'}　{decisionLabel[row.decision]}
            </Typography>
          </li>)}
        </Stack>
      </PageSection>
      {ticket.canConfirm ? <ReferImpact action={action} /> : <Alert severity="warning">本人確認が必要です。</Alert>}
    </Stack>
  </PageBody></PageLayout>;
}
