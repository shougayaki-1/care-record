import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Stack } from '@/components/ui/mui';
import { StatementBreakdown } from '../../admin/ordinary-payroll-candidate/StatementBreakdown';
import { ownStatement, selfStatementEnabled } from './ownStatement';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function OwnStatementPage({ searchParams }: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  if (!selfStatementEnabled()) notFound();
  const { month } = await searchParams;
  if (month !== undefined && (typeof month !== 'string' || !/^\d{4}-\d{2}$/u.test(month))) notFound();
  const detail = await ownStatement(month);
  if (!detail || !selfStatementEnabled()) notFound();
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="自分の給与明細" description={detail.archived
      ? '以前の公開版です。訂正後の明細は未公開です。振込や支給の状況は含みません。'
      : '公開された確定版です。振込や支給の状況は含みません。'}/>
    <Stack spacing={2}>
      <form method="get" action="/app/attendance-v2/me/statements">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <label>給与期間の開始月　<input type="month" name="month" defaultValue={detail.start.slice(0,7)} required/></label>
          <AppButton type="submit">明細を表示</AppButton>
        </Stack>
      </form>
      <StatementBreakdown detail={detail}/>
      <AppButton href="/app/attendance-v2" variant="outlined">勤怠に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
