import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { firstReviewPage, previousRequest, reviewPageHref, reviewPosition, type ReviewQuery } from '../../../reviewPage';
import { multiOfficeInbox, reviewInboxPath } from './inbox';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ReviewList({ searchParams }: {
  searchParams: Promise<ReviewQuery>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const query = await searchParams;
  const after = reviewPosition(query);
  const list = after === undefined ? null : await multiOfficeInbox(after).catch(() => null);
  if (!isAttendanceV2RuntimePermitted() || (!list && after && after.id === null)) notFound();
  return <PageLayout><PageBody maxWidth={680}>
    <PageHeader title="通算実働の閲覧決裁" />
    <Stack spacing={2}>
      {list === false ? <Alert severity="info">この方向に続きの案件はありません。</Alert> : list ?? <Alert severity="info">現在表示できる案件を確認できません。最初の一覧から確認してください。</Alert>}
      {!list && after?.id && <AppButton variant="text" href={reviewPageHref(reviewInboxPath, previousRequest(query.from))}>前に表示した一覧へ</AppButton>}
      {after?.id !== null && <AppButton variant="text" href={reviewPageHref(reviewInboxPath, firstReviewPage)}>最初の一覧へ</AppButton>}
      <AppButton variant="text" href="/app/attendance-v2">勤怠に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
