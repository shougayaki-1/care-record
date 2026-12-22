import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/ui/Layout';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { readOwnVisitGapMonthComparison } from '@/features/attendance-v2/gap-review/readOwnVisitGapMonthComparison';
import { VisitGapComparisonCard } from '@/features/attendance-v2/gap-review/VisitGapComparisonCard';

export const dynamic = 'force-dynamic';
const routeSelection = z.strictObject({
  organizationId: z.uuid(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});
type Params = Record<string, string | string[] | undefined>;

export default async function OwnVisitGapComparisonPage({ searchParams }: { searchParams: Promise<Params> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const scope = routeSelection.safeParse(await searchParams);
  if (!scope.success) notFound();

  const { organizationId, month } = scope.data;
  const admission = await readAttendanceV2SelfContext({ organizationId, projection: 'comparison' });
  if (admission.status !== 'available-context' || admission.organizationId !== organizationId
    || admission.projection !== 'comparison' || admission.mode !== 'comparison') notFound();

  // V1 shifts, service records and template rows could be visible to this session,
  // but do not prove the client's chosen actual source, same-day adjacency or a complete
  // current queue under approved scope/version. No data repository is installed.
  const view = await readOwnVisitGapMonthComparison({ organizationId, monthJst: month });
  return (
    <>
      <PageHeader title="本人の訪問間比較" description={`${month}（日本時間）`} />
      <VisitGapComparisonCard
        view={view}
        unavailableTitle="比較の準備ができていません"
        unavailableDetail="比較に必要な確認済み訪問、分類設定、確認状態を同じ版で取得する準備ができていません。予定や提供記録だけからは判定しません。"
      />
    </>
  );
}
