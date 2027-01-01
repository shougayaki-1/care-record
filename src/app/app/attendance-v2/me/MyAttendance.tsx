'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { useAttendancePermission } from '@/features/attendance/AttendanceNavigation';
import { destinations, listLocation } from '@/features/attendance/navigation';
import { OwnClosureHistory } from '@/features/attendance/OwnClosureHistory';

export function MyAttendance() {
  const { enabled, staffId } = useAttendancePermission();
  const work = listLocation(destinations.personal, useSearchParams()) ?? destinations.personal;
  const history = <OwnClosureHistory key={staffId} />;
  return <PageLayout>
    <PageBody maxWidth="md">
      <PageHeader title="マイ勤怠" />
      <Stack spacing={2}>
        {!enabled && history}
        <SectionCard>
          <Stack spacing={2}>
            <Typography component="h2" variant="h6">勤務と申請</Typography>
            <Typography color="text.secondary">反映された勤務を確認し、不足の補完や訂正、休暇の申請を行います。</Typography>
            <AppButton LinkComponent={Link} href={work}>自分の勤務</AppButton>
            <AppButton LinkComponent={Link} href="/app/shifts/my" variant="outlined">勤務予定を確認</AppButton>
          </Stack>
        </SectionCard>
        <SectionCard>
          <Stack spacing={2}>
            <Typography component="h2" variant="h6">給与</Typography>
            <Typography color="text.secondary">公開された給与明細と、訂正があった場合の差額を確認できます。</Typography>
            <AppButton LinkComponent={Link} variant="outlined" href={destinations.statements}>自分の給与明細</AppButton>
            <AppButton LinkComponent={Link} variant="text" href={destinations.connector}>外部連携の確認・停止</AppButton>
          </Stack>
        </SectionCard>
        {enabled && history}
      </Stack>
    </PageBody>
  </PageLayout>;
}
