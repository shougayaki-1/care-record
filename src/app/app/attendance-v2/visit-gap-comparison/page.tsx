import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/ui/Layout';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { readOwnVisitGapMonthComparison } from '@/features/attendance-v2/gap-review/readOwnVisitGapMonthComparison';
import { VisitGapComparisonCard } from '@/features/attendance-v2/gap-review/VisitGapComparisonCard';
import { readSelfAttendanceWorkspace } from '../me/readSelfAttendanceWorkspace';
import { resolveSelfAttendanceMonth } from '../me/selfAttendanceMonth';

export const dynamic = 'force-dynamic';
const routeSelection = z.strictObject({ month: z.string().optional() });
type Params = Record<string, string | string[] | undefined>;

export default async function OwnVisitGapComparisonPage({ searchParams }: { searchParams: Promise<Params> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const scope = routeSelection.safeParse(await searchParams);
  if (!scope.success) notFound();
  const month = resolveSelfAttendanceMonth(scope.data.month, new Date());
  if (!month) notFound();

  // Current workspace came from the authenticated self page's selector, not
  // from URL parameters or captured preference. It is not admission.
  const selected = await readSelfAttendanceWorkspace();
  if (!selected) notFound();
  const { actorId, organizationId } = selected;
  const requested = { organizationId, projection: 'comparison' } as const;
  const before = await readAttendanceV2SelfContext(requested);
  if (before.status !== 'available-context' || before.organizationId !== organizationId || before.actorId !== actorId
    || before.projection !== 'comparison' || before.mode !== 'comparison'
    || !isAttendanceV2RuntimePermitted()) notFound();

  // V1 shifts, service records and template rows could be visible to this
  // session, but they do not prove canonical actuals or a complete current
  // exception queue. No data repository is installed.
  const view = await readOwnVisitGapMonthComparison({ organizationId, monthJst: month.month });

  // A new workspace selection or grant generation must not receive the old
  // response. Revalidate even the held/empty result before rendering it.
  const latestSelection = await readSelfAttendanceWorkspace();
  if (!latestSelection || latestSelection.actorId !== actorId || latestSelection.organizationId !== organizationId
    || !isAttendanceV2RuntimePermitted()) notFound();
  const after = await readAttendanceV2SelfContext(requested);
  if (after.status !== 'available-context' || after.actorId !== actorId || after.organizationId !== organizationId
    || after.staffId !== before.staffId || after.mode !== before.mode || after.projection !== before.projection
    || after.modeVersion !== before.modeVersion || after.grantVersion !== before.grantVersion
    || !isAttendanceV2RuntimePermitted()) notFound();

  return (
    <>
      <PageHeader title="本人の訪問間比較" description={month.label + '（日本時間）'} />
      <VisitGapComparisonCard
        view={view}
        unavailableTitle="比較の準備ができていません"
        unavailableDetail="比較に必要な確認済み訪問、分類設定、確認状態を同じ版で取得する準備ができていません。予定や提供記録だけからは判定しません。"
      />
    </>
  );
}
