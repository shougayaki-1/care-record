import { unconfirmedReviewPage } from '../QueueReadNotice';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { firstReviewPage, previousRequest, reviewPageHref, reviewPosition, type ReviewQuery } from '../reviewPage';
import { workflowLinks, reviewInboxPath } from './access';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ReviewList({ searchParams }: {
  searchParams: Promise<ReviewQuery & { recheck?: string }>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const query = await searchParams;
  const after = reviewPosition(query);
  const list = after === undefined ? null : await workflowLinks(after).catch(() => null);
  if (!isAttendanceV2RuntimePermitted()) notFound();
  if (list === null) return unconfirmedReviewPage(reviewInboxPath,
    after?.id ? reviewPageHref(reviewInboxPath, previousRequest(query.from)) : undefined);
  return <PageLayout><PageBody maxWidth={680}>
    <PageHeader title="本人・担当の申請案件" />
    <Stack spacing={2}>
      {query.recheck === '1' && <Alert severity="warning">
        再申請の結果を確認できませんでした。現在の一覧で申請状況を確認してください。
      </Alert>}
      {list === false ? <Alert severity="info">この方向に続きの案件はありません。</Alert> : list}
      {!list && after?.id && <AppButton variant="text" href={reviewPageHref(reviewInboxPath, previousRequest(query.from))}>前に表示した一覧へ</AppButton>}
      {after?.id !== null && <AppButton variant="text" href={reviewPageHref(reviewInboxPath, firstReviewPage)}>最初の一覧へ</AppButton>}
      <AppButton variant="text" href="/app/attendance-v2">勤怠に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
