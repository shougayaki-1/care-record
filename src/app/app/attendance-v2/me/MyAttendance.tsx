'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Stack } from '@/components/ui/mui';
import { useAttendancePermission } from '@/features/attendance/AttendanceNavigation';
import { destinations } from '@/features/attendance/navigation';
import { OwnClosureHistory } from '@/features/attendance/OwnClosureHistory';
import { WorkCalendar } from '@/features/attendance/work/WorkCalendar';
import { WorkExplorer } from '../work/WorkExplorer';
import { MyStatements } from './statements/MyStatements';

// Only hand off the visible dates and view. The statement filter is a
// closing month. It must never replace the selected work period on return.
function personalLinks(params: Pick<URLSearchParams, 'get'>) {
  const work = new URLSearchParams();
  for (const key of ['start', 'end', 'day']) {
    const date = z.iso.date().safeParse(params.get(key));
    if (date.success) work.set(key, date.data);
  }
  if (params.get('view') === 'list') work.set('view', 'list');
  const statements = new URLSearchParams(work);
  const date = work.get('day') ?? work.get('start');
  if (date) statements.set('month', date.slice(0, 7));
  return {
    work: destinations.personal + (work.size ? '?' + work : ''),
    statements: destinations.statements + (statements.size ? '?' + statements : ''),
  };
}

export function MyAttendance() {
  const { enabled, staffId } = useAttendancePermission();
  const statements = usePathname() === destinations.statements;
  const params = useSearchParams();
  const links = personalLinks(params);
  const history = <OwnClosureHistory key={'closure:' + staffId} />;
  return <PageLayout>
    <PageBody maxWidth={false}>
      <PageHeader title="マイ勤怠" />
      <Stack spacing={2}>
        <Stack component="nav" aria-label="マイ勤怠の表示" direction="row" useFlexGap flexWrap="wrap" sx={{
          borderBottom: 1, borderColor: 'divider',
          '& a': { borderRadius: 0, borderBottom: 3, borderColor: 'transparent', color: 'text.secondary' },
          '& a[aria-current]': { borderColor: 'primary.main', color: 'primary.main' },
        }}>
          <AppButton LinkComponent={Link} href={links.work} variant="text" aria-label="自分の勤務"
            aria-current={statements ? undefined : 'page'}>勤務</AppButton>
          <AppButton LinkComponent={Link} href={links.statements} variant="text" aria-label="自分の給与明細"
            aria-current={statements ? 'page' : undefined}>給与明細</AppButton>
        </Stack>
        {statements ? <MyStatements key={staffId} month={params.get('month') ?? undefined} /> : <>
          {!enabled && history}
          <WorkExplorer key={staffId} employee embedded DayPickerComponent={WorkCalendar} />
          {enabled && history}
        </>}
        <Stack direction="row" useFlexGap flexWrap="wrap">
          <AppButton LinkComponent={Link} href="/app/shifts/my" variant="text">勤務予定を確認</AppButton>
          <AppButton LinkComponent={Link} variant="text" href={destinations.connector}>外部連携の確認・停止</AppButton>
        </Stack>
      </Stack>
    </PageBody>
  </PageLayout>;
}
