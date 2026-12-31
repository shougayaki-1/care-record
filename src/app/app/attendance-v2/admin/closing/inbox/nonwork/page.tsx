import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { withSafeError } from '@/utils/errors';
import { closeInboxPath } from '../closeInbox';
import { confirmNonwork, prepareNonwork, readSelectedNonwork } from './nonworkBatch';
import { NonworkForm } from './NonworkForm';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function NonworkPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const value = await prepareNonwork(await searchParams);
  if (!value || !isAttendanceV2RuntimePermitted()) notFound();
  const { plan, rows } = value;
  async function confirm(form: FormData) {
    'use server';
    return withSafeError('confirmAssignedNonwork', () => confirmNonwork(plan, form));
  }
  async function readback(form: FormData) {
    'use server';
    return withSafeError('readAssignedNonwork', () => readSelectedNonwork(plan, form));
  }
  return <PageLayout>
    <InnerPageHeader title={plan.month + ' の非勤務確認'} titleComponent="h1" />
    <PageBody maxWidth="sm">
      <Stack spacing={2}>
        <Typography>保護資料と照合できる担当票だけを確認します。未提出や予定のない日を非勤務にする操作は含みません。</Typography>
        <NonworkForm key={randomUUID()} rows={rows} action={confirm} readbackAction={readback} />
        <AppButton href={closeInboxPath} variant="outlined">残っている担当票を確認する</AppButton>
      </Stack>
    </PageBody>
  </PageLayout>;
}
