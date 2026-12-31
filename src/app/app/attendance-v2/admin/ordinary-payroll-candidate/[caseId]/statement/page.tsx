import { allocationValueDeadlineLive } from '../../../allocation-value-policy/allocationValueWeb';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';
import { withActionResult } from '@/utils/errors';
import { statements, statementsEnabled, statementEntry } from '../../statementPorts';
import { ORDINARY_PAYROLL_CANDIDATE_PATH, payrollCaseReference } from '../../OrdinaryPayrollCandidateScreen';
import { StatementBreakdown } from '../../StatementBreakdown';
import { StatementActionPanel } from '../../StatementActionPanel';
import { z } from 'zod';
import { directorySearch } from '../../candidateNavigation';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;
export default async function StatementPage({ params, searchParams }: {
  params: Promise<{ caseId: string }>; searchParams?: Promise<{ periods?: string | string[] }>;
}) {
  if (!statementsEnabled()) notFound();
  const key = z.uuid().regex(/^[a-f0-9-]+$/u).safeParse((await params).caseId);
  if (!key.success) notFound();
  const query = z.strictObject({ periods: z.literal('1').optional() }).safeParse((await searchParams) ?? {});
  if (!query.success) notFound();
  const search = directorySearch(query.data);
  const path = ORDINARY_PAYROLL_CANDIDATE_PATH + '/' + key.data;
  const list = ORDINARY_PAYROLL_CANDIDATE_PATH + search + (query.data.periods ? '#candidate-' + payrollCaseReference(key.data) : '');
  const found = await statements.read(key.data);
  if (!found) {
    if (!await statementEntry(key.data) || !statementsEnabled()) notFound();
    return <PageLayout><PageBody maxWidth={760}>
      <PageHeader title="給与明細"/>
      <Alert severity="warning">現在の明細を確認できません。締め版、単価や支給項目の確認状況、担当の手続きを確認してください。</Alert>
      <AppButton href={path + search}>算定根拠を確認</AppButton>
      <AppButton href={list} variant="text">給与候補一覧に戻る</AppButton>
    </PageBody></PageLayout>;
  }
  const { binding, detail, worker, action } = found;
  if (!statementsEnabled() || !allocationValueDeadlineLive(binding.deadline)) notFound();
  const request = randomUUID();
  async function submitAction(form: FormData) {
    'use server';
    return withActionResult('attendanceV2Statement', () => statements.submit(binding, request, form));
  }
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title={worker + 'の給与明細'} description={'照合番号 ' + payrollCaseReference(key.data)}/>
    <Stack spacing={2}>
      <Alert severity="info">承認済みの勤怠と給与設定から算定しました。支給や外部送信は行いません。</Alert>
      <StatementBreakdown detail={detail}/>
      <AppButton href={path + (detail.calculation === 'multirate' ? '/multirate' : search)} variant="outlined">元の実績と単価の適用根拠を確認</AppButton>
      <StatementActionPanel key={request} action={action} worked={detail.worked} gross={detail.gross} submitAction={submitAction}/>
      <AppButton href={list} variant="text">給与候補一覧に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
