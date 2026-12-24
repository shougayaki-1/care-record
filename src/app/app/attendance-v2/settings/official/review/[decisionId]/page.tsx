import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { confirmAttendanceV2OfficeSourceSelection, reviewAttendanceV2OfficeSourceSelection } from '@/app/actions/attendanceV2OfficeSourceSelection';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { formatOfficeSettingTime, sourceNames } from '../../presentation';
import { ConfirmOfficeSource, type OfficeSourceOutcome } from './ConfirmOfficeSource';

export const dynamic = 'force-dynamic';

export default async function AttendanceV2OfficeSourceReviewPage({ params, searchParams }: {
  params: Promise<{ decisionId: string }>;
  searchParams: Promise<{ organizationId?: string | string[] }>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const { decisionId } = await params;
  const { organizationId } = await searchParams;
  const result = await reviewAttendanceV2OfficeSourceSelection({ organizationId, decisionId });
  if (result.status === 'denied' || !isAttendanceV2RuntimePermitted()) notFound();
  if (result.status === 'held') return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="正式出典設定の確認" />
    <Alert severity="warning">承認票の確認を続けられません。適用日・変更履歴・権限を担当者に確認してください。</Alert>
  </PageBody></PageLayout>;

  const { review } = result;
  const scope = { organizationId: review.organizationId, decisionId: review.decisionId, reviewId: review.reviewId, stage: review.stage };
  async function apply(previous: OfficeSourceOutcome, form: FormData): Promise<OfficeSourceOutcome> {
    'use server';
    if (previous !== 'review' || form.getAll('intent').length !== 1 || form.get('intent') !== 'confirm-office-source' ||
        form.getAll('password').length !== 1 || !isAttendanceV2RuntimePermitted()) return 'denied';
    const password = form.get('password');
    if (typeof password !== 'string') return 'denied';
    return (await confirmAttendanceV2OfficeSourceSelection({ ...scope, password })).status;
  }

  const settingsLink = `/app/attendance-v2/settings/official?${new URLSearchParams({
    organizationId: review.organizationId, officeId: review.officeId, date: review.from,
  })}`;
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="正式出典設定の確認" description={review.stage === 'approve'
      ? '規程・対象・適用期間を照合し、この内容を承認するか判断します。承認だけでは設定は変更されません。'
      : '別の責任者が承認した内容を確認します。値や適用日はこの画面で変更できません。'} />
    <Stack spacing={2}>
      <PageSection component="section">
        <Typography component="h2" variant="h6">{review.officeLabel}</Typography>
        <Typography>変更前：{review.previousSource === null ? 'この期間に登録された版なし' : `${sourceNames[review.previousSource]}（版 ${review.supersedesRevision}）`}</Typography>
        <Typography>変更後：{sourceNames[review.sourceSelection]}</Typography>
        <Typography>適用期間：{review.from} から {review.until} の前日まで</Typography>
        {review.approvedAt ? <Typography>承認：{formatOfficeSettingTime(review.approvedAt)}（日本時間）</Typography>
          : <Typography>状態：責任者の承認待ち</Typography>}
        <Typography sx={{ overflowWrap: 'anywhere' }}>確認資料参照：{review.approvalBasisId}</Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>規程版参照：{review.ruleRevisionId}</Typography>
        <Typography>確認の期限：{formatOfficeSettingTime(review.reviewExpiresAt)}（日本時間）</Typography>
      </PageSection>
      <PageSection>
        {review.canReauthenticateWithPassword ? <ConfirmOfficeSource action={apply} stage={review.stage} /> :
          <Alert severity="warning">このアカウントでは、パスワードによる本人確認を利用できません。</Alert>}
        <AppButton href={settingsLink} variant="text" sx={{ mt: 1, minHeight: 44 }}>正式設定の照会へ</AppButton>
      </PageSection>
    </Stack>
  </PageBody></PageLayout>;
}
