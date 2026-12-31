import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Stack } from '@/components/ui/mui';
import type { StatementDetail } from '@/features/attendance-v2/ordinary-payroll-candidate/statement';
import { StatementBreakdown } from '../../admin/ordinary-payroll-candidate/StatementBreakdown';

/** Presentation of an already authorized, published own statement.
 * A payroll period is not a calendar month; returning to my attendance
 * must not silently select the start month of a cross-month payroll period.
 * Both destinations independently perform their existing authorization. */
export function OwnStatementView({ detail }: { detail: StatementDetail }) {
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="自分の給与明細" description={detail.archived
      ? '以前の公開版です。訂正後の明細は未公開です。振込や支給の状況は含みません。'
      : '公開された確定版です。振込や支給の状況は含みません。'}/>
    <Stack spacing={2}>
      <Stack component="nav" aria-label="勤怠の確認先" direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton href="/app/attendance-v2/me" variant="outlined" sx={{ minHeight: 44 }}>
          マイ勤怠に戻る
        </AppButton>
      </Stack>
      <form method="get" action="/app/attendance-v2/me/statements">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <label>給与期間の開始月　<input type="month" name="month" defaultValue={detail.start.slice(0,7)} required/></label>
          <AppButton type="submit">明細を表示</AppButton>
        </Stack>
      </form>
      <StatementBreakdown detail={detail}/>
      <AppButton href="/app/attendance-v2" variant="outlined" sx={{ minHeight: 44 }}>勤怠・給与トップに戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
