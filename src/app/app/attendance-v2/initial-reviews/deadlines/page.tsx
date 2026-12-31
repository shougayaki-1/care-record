import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { missingBreakSeconds } from '@/features/attendance-v2/comparison-service/reviewWarnings';
import { INITIAL_REVIEW_PATH, reviewWorkedDuration } from '../reviewPresentation';
import { readDeadlines } from './readDeadlines';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const date = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });

export default async function PendingDeadlines() {
  const items = await readDeadlines();
  if (!items) notFound();
  return <PageLayout>
    <InnerPageHeader title="確認期限と代替確認" titleComponent="h1" />
    <PageBody maxWidth="sm">
      <Stack spacing={2}>
        {items.length > 0 && <Typography>未承認のため確定は保留中です。通知を既読にしても、勤務の承認にはなりません。</Typography>}
        {items.length === 0 && <Typography role="status">この一覧に確認期限が設定された勤務申告はありません。</Typography>}
        {items.map(row => {
          const shortage = missingBreakSeconds(row.workedSeconds, row.breakSeconds);
          const href = INITIAL_REVIEW_PATH + '/' + row.caseId + (row.correction ? '/revision' : '');
          return <SectionCard key={row.caseId}>
            <Stack spacing={1.5}>
              <Typography component="h2" variant="h6">
                {row.workDate}　{row.correction ? '訂正' : '初回申告'}の{row.handover ? '代替確認' : '審査'}
              </Typography>
              <Typography>確認期限（日本時間） <time dateTime={row.dueAt}>{date.format(new Date(row.dueAt))}</time></Typography>
              <Typography>暫定の実働 {reviewWorkedDuration(row.workedSeconds)}</Typography>
              {shortage > 0 && <Alert severity="warning">
                申告された休憩が{reviewWorkedDuration(shortage)}不足しています。実働からは差し引いていません。
              </Alert>}
              {row.handover && <Typography>
                期限前に実際の勤務と支払手続を責任者と確認してください。未確認時間をゼロにしたり、支払期日を延期したりしないでください。
              </Typography>}
              <AppButton variant="outlined" href={row.handover ? '/app/attendance-v2/admin/closing/inbox' : href}>
                {row.handover ? '担当の締め確認票を開く' : '申告内容を審査する'}
              </AppButton>
            </Stack>
          </SectionCard>;
        })}
        <AppButton variant="outlined" href="/app/attendance-v2/workflow">休暇・照合などの申請案件を確認</AppButton>
        <AppButton variant="text" href={INITIAL_REVIEW_PATH}>本人提出の審査に戻る</AppButton>
      </Stack>
    </PageBody>
  </PageLayout>;
}
