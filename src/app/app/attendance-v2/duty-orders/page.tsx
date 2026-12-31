import { unconfirmedReviewPage } from '../QueueReadNotice';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { manualReviewTodayJst } from '../initial-reviews/manualInitialReviewWeb';
import { SubmittedIntervals } from '../initial-reviews/SubmittedIntervals';
import { readDutyOrders } from './orders';
import { ReviewPageNav } from '../ReviewPageNav';
import { firstReviewPage, previousRequest, reviewPageHref, reviewPosition, type ReviewQuery } from '../reviewPage';
import { SignOrder } from './SignOrder';

export const dynamic = 'force-dynamic';

const strategies = {
  'on-submit': '提出と同時に承認します。事前に署名した全区間と一致する場合に限ります。',
  exceptions: '整合時は自動承認し、差異のある提出は個別確認に回します。',
  'two-person': '一次承認の後、別の担当者が最終承認します。',
  'self-first': '事前指定の範囲で自分の勤務を一次承認します。別の担当者による最終承認が必要です。',
};

export default async function DutyOrdersPage({ searchParams }: { searchParams: Promise<ReviewQuery & { day?: string }> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const query = await searchParams;
  const date = query.day ?? manualReviewTodayJst();
  const after = reviewPosition(query);
  const list = after === undefined ? null : await readDutyOrders(date, after).catch(() => null);
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const route = '/app/attendance-v2/duty-orders';
  const dateSelection = <Stack component="form" method="get" action={route}
    direction={{ xs: 'column', sm: 'row' }} spacing={1}>
    <AppTextField label="勤務日" name="day" type="date" defaultValue={date} required />
    <AppButton type="submit" variant="outlined">指定日を表示</AppButton>
  </Stack>;
  if (!list || (!after?.id && !list.tasks.length)) return unconfirmedReviewPage(
    reviewPageHref(route, firstReviewPage, date), after?.id ? reviewPageHref(route, previousRequest(query.from), date) : undefined, dateSelection);
  return <PageLayout><PageBody maxWidth={680}>
    <PageHeader title="事前決裁と一次承認" description="担当者として指定された案件を勤務日ごとに確認します。" />
    <Stack spacing={2}>
      {dateSelection}
      {list && !list.tasks.length && <Alert severity="info">{after?.id ? 'この方向に続きの案件はありません。' : 'この日に表示できる案件はありません。'}</Alert>}
      {list?.tasks.map(({ row, sign }) => <PageSection key={row.orderId} component="section">
        <Stack spacing={2}>
          <Typography variant="h6" component="h2">{row.worker}　{row.workDate}</Typography>
          <Typography>{strategies[row.strategy]}</Typography>
          <SubmittedIntervals record={row} />
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            規程 第{row.policyVersion}版　根拠 {row.basis}<br />
            署名期限 {new Date(row.expiresAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}（日本時間）
          </Typography>
          {row.signed ? <Alert severity="success">署名済みです。</Alert> : <SignOrder sign={sign} />}
        </Stack>
      </PageSection>)}
      {list && after && <ReviewPageNav path={route} position={after} day={date} previous={list.previous} next={list.next} />}
      {after?.id && !list?.tasks.length && <AppButton variant="text" href={reviewPageHref(route, previousRequest(query.from), date)}>前に表示した一覧へ</AppButton>}
      {after?.id !== null && <AppButton variant="text" href={reviewPageHref(route, firstReviewPage, date)}>最初の一覧へ</AppButton>}
      <AppButton variant="text" href="/app/attendance-v2">勤怠に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
