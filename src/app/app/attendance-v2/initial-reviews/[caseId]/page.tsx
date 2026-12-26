import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';
import { ManualInitialReviewView } from '../ManualInitialReviewView';
import { manualInitialReviewPorts } from '../manualInitialReviewPorts';
import { confirmManualInitialReview, readManualInitialReview } from '../manualInitialReviewWeb';
import { prepareManualCorrection } from '../../manualRevisionServer';
import { INITIAL_REVIEW_PATH, type ReviewOperation } from '../reviewPresentation';
import { reviewReturn } from '../workbench/reviewReturn';
import { dailyReviewReturn, type InitialReviewReturnParams } from '../dailyReviewReturn';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ManualInitialReviewDayPage({ params, searchParams }: Readonly<{ params: Promise<{ caseId: string }>; searchParams?: Promise<InitialReviewReturnParams> }>) {
  if (!manualInitialReviewPorts.permitted()) notFound();
  const { caseId } = await params;
  const page = await readManualInitialReview(caseId, manualInitialReviewPorts);
  if (!manualInitialReviewPorts.permitted() || page.state === 'denied') notFound();
  const navigation = await searchParams;
  const actualDay = page.state === 'ready' ? page.view.workDate : undefined;
  const workbenchReturn = navigation?.returnDate === undefined ? reviewReturn(navigation, actualDay) : null;
  const dailyReturn = dailyReviewReturn(navigation, actualDay);
  const returnTo = workbenchReturn ?? dailyReturn;
  if (page.state !== 'ready') return (
    <PageLayout><PageBody maxWidth="sm">
      <PageHeader title="本人提出の確認" />
      <Stack spacing={2} alignItems="flex-start">
        <Alert severity="info" role="status">提出の内容を確認できないため、表示を保留しています。</Alert>
        <AppButton href={returnTo?.href??INITIAL_REVIEW_PATH} variant="outlined">{returnTo?'担当案件一覧へ戻る':'審査一覧へ'}</AppButton>
      </Stack>
    </PageBody></PageLayout>
  );
  const pin = page.confirm;
  const confirm: ReviewOperation = async command => {
    'use server';
    return pin ? confirmManualInitialReview(pin, command, manualInitialReviewPorts) : 'denied';
  };
  const revision = page.view.decisionState !== 'pending' ? await prepareManualCorrection({ caseId }) : null;
  if (!manualInitialReviewPorts.permitted()) notFound();
  // A new authorization can bind another source version even for the same case.
  // Never carry an open decision or a remand draft into that submission.
  return <ManualInitialReviewView key={randomUUID()} record={page.view} readbackHref={`${INITIAL_REVIEW_PATH}/${caseId}`+(returnTo?.query??'')} backHref={returnTo?.href} backLabel={dailyReturn ? '対象日の審査一覧へ' : undefined}
    submit={pin ? confirm : undefined} revisionHref={revision ? `${INITIAL_REVIEW_PATH}/${caseId}/revision`+(returnTo?.query??'') : undefined} />;
}
