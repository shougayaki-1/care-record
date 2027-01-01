'use client';

import Link from 'next/link';
import { useContext } from 'react';
import { AppButton, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { AttendanceSettingsPanel } from '@/features/attendance/AttendanceSettingsPanel';
import { destinations } from '@/features/attendance/navigation';
import { OfficeChanged, useAttendancePermission } from '@/features/attendance/AttendanceNavigation';

export default function AttendanceSettings() {
  const a = useAttendancePermission();
  const changed = useContext(OfficeChanged);
  const { currentOrg } = useWorkspace();
  if (!currentOrg) return null;
  return <PageLayout>
    <PageBody maxWidth="md">
      <PageHeader title="勤怠・給与設定" description={currentOrg.name} />
      <Stack spacing={2}>
        <SectionCard>
          <Stack spacing={1.5}>
            <Typography variant="h6" component="h2">勤務と給与の規則</Typography>
            {a.work_settings && <AppButton LinkComponent={Link} href={destinations.workSettings} variant="outlined">
              勤務規則・休日
            </AppButton>}
            {(a.payroll_manage || a.any_payroll_manage) && <AppButton LinkComponent={Link}
              href={destinations.payrollSettings} variant="outlined">給与設定</AppButton>}
          </Stack>
        </SectionCard>
        {a.owner && <>
          <SectionCard>
            <Stack spacing={1.5}>
              <Typography variant="h6" component="h2">職員と担当範囲</Typography>
              <AppButton LinkComponent={Link} variant="outlined" href="/app/staff/attendance">所属・在籍期間と勤怠の対象</AppButton>
              <AppButton LinkComponent={Link} variant="outlined" href="/app/accounts/attendance">勤怠・給与の権限</AppButton>
            </Stack>
          </SectionCard>
          <AttendanceSettingsPanel key={currentOrg.id} section="office" organizationId={currentOrg.id} onOfficeChanged={changed} />
        </>}
      </Stack>
    </PageBody>
  </PageLayout>;
}
