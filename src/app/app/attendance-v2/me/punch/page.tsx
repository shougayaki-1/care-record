import { notFound } from 'next/navigation';
import { InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { withSafeError } from '@/utils/errors';
import { Typography } from '@/components/ui/mui';
import { PunchSyncReadback } from '@/features/attendance-v2/punch-sync/PunchSyncReadback';
import { ownPunchDay, punchAdmission, submitPunch } from './punchWeb';
import { PunchPanel } from './PunchPanel';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function OwnPunch() {
  const admission = await punchAdmission().catch(() => null);
  if (!admission) notFound();
  const day = await ownPunchDay(admission).catch(() => null);
  if (!day) notFound();
  const { scope } = admission;
  async function sync(input: unknown) {
    'use server';
    return withSafeError('submitOwnPunch', () => submitPunch(scope, input));
  }
  const local = process.env.APP_ENV === 'test' && process.env.E2E_TEST_ENV === 'true'
    && process.env.E2E_PUNCH_JOURNAL === 'true' && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.E2E_SUPABASE_TARGET_URL ?? '');
  return <PageLayout>
    <InnerPageHeader title="自分の打刻" titleComponent="h1" />
    <PageBody maxWidth="sm"><SectionCard>
      <PunchPanel key={scope} journal={local ? scope : undefined} sync={sync} />
    </SectionCard>
      {day.message && <Typography>{day.message}</Typography>}
      <PunchSyncReadback view={day.view} />
    </PageBody>
  </PageLayout>;
}
