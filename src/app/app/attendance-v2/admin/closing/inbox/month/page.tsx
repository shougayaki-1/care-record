import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { Alert, Stack } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { withActionResult, withSafeError } from '@/utils/errors';
import { closeInboxPath } from '../closeInbox';
import { confirmMonthCloseBatch, prepareMonthCloseBatch, readMonthCloseBatch } from './monthCloseBatch';
import { MonthCloseBatchPanel } from './MonthCloseBatchPanel';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function MonthCloseBatchPage({ searchParams }: Readonly<{
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const prepared = await prepareMonthCloseBatch(await searchParams);
  if (!prepared || !isAttendanceV2RuntimePermitted()) notFound();
  if (prepared.status === 'limit') return (
    <PageLayout>
      <InnerPageHeader title="初回月締めの事前検査" titleComponent="h1" />
      <PageBody maxWidth="sm">
        <Stack spacing={2}>
          <Alert severity="warning">
            対象月の確認票が30件を超えるか、担当一覧が10ページに収まりません。個別の確認票から進めてください。
          </Alert>
          <AppButton href={closeInboxPath} variant="outlined">担当の確認票一覧に戻る</AppButton>
        </Stack>
      </PageBody>
    </PageLayout>
  );

  const { plan, view } = prepared;
  async function confirm(form: FormData) {
    'use server';
    return withSafeError('confirmAssignedAttendanceMonth', () => confirmMonthCloseBatch(plan, form));
  }
  async function readback() {
    'use server';
    return withActionResult('readAssignedAttendanceMonth', async () => readMonthCloseBatch(plan));
  }
  const actionable = plan.pins.some(Boolean);
  return <MonthCloseBatchPanel key={randomUUID()} view={view} inboxHref={closeInboxPath}
    action={actionable ? confirm : undefined} readbackAction={actionable ? readback : undefined} />;
}
