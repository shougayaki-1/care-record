import { readVisitDutyNavigation } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { SelfVerifiedActualsView } from './SelfVerifiedActualsView';
import { selfVerifiedActualsPorts } from './selfVerifiedActualsPorts';
import { readSelfVerifiedActualsPage } from './selfVerifiedActualsWeb';

export const dynamic = 'force-dynamic';

export default async function SelfVerifiedActualsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const page = await readSelfVerifiedActualsPage(await searchParams, new Date(), {
    ...selfVerifiedActualsPorts, readVisitDutyNavigation,
  });
  if (!page) notFound();
  return <SelfVerifiedActualsView {...page} />;
}
