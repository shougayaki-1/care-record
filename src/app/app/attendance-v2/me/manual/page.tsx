import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { MANUAL_DAY_ENTRY, resolveColdManualDayEntry } from './coldManualDayEntry';
import { manualOwnEntryPorts } from './manualOwnEntryPorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ManualDayEntryPicker({ searchParams }: Readonly<{
  searchParams: Promise<{ workDate?: string | string[] }>;
}>) {
  if (!manualOwnEntryPorts.permitted()) notFound();
  const { workDate } = await searchParams;
  const admission = await resolveColdManualDayEntry(workDate, manualOwnEntryPorts);
  if (!manualOwnEntryPorts.permitted() || admission.state === 'unavailable') notFound();
  if (admission.state === 'open') redirect(admission.href);

  return <PageLayout>
    <InnerPageHeader title="自分の勤務入力" titleComponent="h1" />
    <PageBody maxWidth="sm">
      <SectionCard>
        <Stack component="form" method="get" action={MANUAL_DAY_ENTRY} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
          <Typography color="text.secondary">入力または提出状況を確認する勤務日を選びます。月の集計がまだなくても、この画面から進めます。</Typography>
          <AppTextField type="date" label="勤務日（日本時間）" name="workDate" required
            defaultValue={admission.today} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: admission.today } }} />
          <AppButton type="submit">勤務日を開く</AppButton>
        </Stack>
      </SectionCard>
    </PageBody>
  </PageLayout>;
}
