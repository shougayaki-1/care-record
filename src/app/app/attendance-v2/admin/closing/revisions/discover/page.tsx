import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { discoveryPath, readMonthDiscovery } from './monthDiscoveryWeb';
import { monthDiscoveryPorts } from './monthDiscoveryPorts';
import { readMonthRevisionEntry } from '../../monthRevisionEntryWeb';
import { monthRevisionEntryPorts } from '../../monthRevisionEntryPorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const listPath = '/app/attendance-v2/admin/closing/revisions';

export default async function DiscoverRevisionMonths({ searchParams }: Readonly<{
  searchParams: Promise<{ after?: string | string[] }>;
}>) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const { after } = await searchParams;
  const found = await readMonthDiscovery(monthDiscoveryPorts, after);
  // A revoked/stale cursor can recover to the first page only for a
  // separately authorized operator. Direct unauthorized entry is denied.
  if (!found && (after === undefined || !await readMonthRevisionEntry(monthRevisionEntryPorts))) notFound();
  if (!isAttendanceV2RuntimePermitted()) notFound();
  return <PageLayout><InnerPageHeader title="締め解除・締め直しの担当月" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      <Typography>現在の専用権限と締めの条件を照合した担当月を表示します。対象月を開くと職員ごとの担当案件を確認できます。実際の解除・締め直しには別の本人確認が必要です。</Typography>
      {found && found.months.length ? <SectionCard><Stack component="nav" aria-label="確認できた担当月" spacing={1}>
        {found.months.map(month => <AppButton key={month} href={listPath + '?month=' + month} variant="outlined">
          {month.replace('-', '年')}月の担当案件を確認
        </AppButton>)}
      </Stack></SectionCard> : <Alert severity="info" role="status">
        {found?.nextCaseId ? 'このページには確認できた担当月がありません。続きの担当月を確認できます。'
          : found ? '確認できた担当月はありません。対象月を指定して確認することもできます。'
          : '担当月を確認できません。最新の権限と状態を確認してください。'}
      </Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        {after !== undefined && <AppButton href={discoveryPath} variant="text">最初のページへ</AppButton>}
        {found?.nextCaseId && <AppButton href={discoveryPath + '?after=' + encodeURIComponent(found.nextCaseId)}
          variant="outlined">続きの担当月を確認</AppButton>}
      </Stack>
      <AppButton href={listPath} variant="outlined">対象月を指定して確認</AppButton>
      <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
