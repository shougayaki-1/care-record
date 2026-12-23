import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/ui/Layout';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readManagerComparisonPage } from '@/features/attendance-v2/comparison-service/readManagerComparisonPage';
import { ManagerComparisonEvidence } from '@/features/attendance-v2/comparison-service/ManagerComparisonEvidence';

export const dynamic = 'force-dynamic';

export default async function ManagerComparisonPage({ params }: { params: Promise<{ comparisonKey: string }> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const { comparisonKey } = await params;
  // No deployed detail-grant/authorized snapshot provider. Existing management
  // membership, workspace ownership and self grants do not fall back here.
  const view = await readManagerComparisonPage(comparisonKey);
  if (view.status === 'unavailable') notFound();
  return (
    <>
      <PageHeader title="勤務区間の比較" description="同一事業所内の明示的な詳細比較権限がある場合の表示です。" />
      <ManagerComparisonEvidence view={view} />
    </>
  );
}
