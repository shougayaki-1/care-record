'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Box, Stack } from '@/components/ui/mui';
import { designTokens } from '@/theme';
import { useAttendancePermission } from '@/features/attendance/AttendanceNavigation';
import { destinations, listLocation, personalStatementMonth } from '@/features/attendance/navigation';
import { currentMonth } from '@/features/attendance/payroll/presentation';
import { OwnClosureHistory } from '@/features/attendance/OwnClosureHistory';
import { WorkCalendar } from '@/features/attendance/work/WorkCalendar';
import { WorkExplorer } from '../work/WorkExplorer';
import { MyStatements } from './statements/MyStatements';

// Only hand off display coordinates. A chosen statement month must never
// overwrite the work dates, including an explicit choice of all periods.
function personalLinks(params: Pick<URLSearchParams, 'get' | 'getAll'>, showingStatements: boolean) {
  const work = new URLSearchParams(listLocation(destinations.personal, params)?.split('?')[1]);
  const filter = personalStatementMonth(params, showingStatements);
  if (filter !== undefined) work.set('statementMonth', filter);
  const statements = new URLSearchParams(work);
  statements.delete('statementMonth');
  const date = work.get('day') ?? work.get('start');
  if (filter !== undefined) statements.set('month', filter);
  else if (date) statements.set('month', date.slice(0, 7));
  return {
    work: destinations.personal + (work.size ? '?' + work : ''),
    statements: destinations.statements + (statements.size ? '?' + statements : ''),
  };
}

export function MyAttendance() {
  const { enabled, staffId } = useAttendancePermission();
  const statements = usePathname() === destinations.statements;
  const params = useSearchParams();
  const links = personalLinks(params, statements);
  const history = <OwnClosureHistory key={'closure:' + staffId} />;
  const visibleWork = new URLSearchParams(links.work.split('?')[1]);
  const shiftMonth = (visibleWork.get('day') ?? visibleWork.get('start'))?.slice(0, 7) ?? currentMonth();
  return <PageLayout>
    <PageBody maxWidth={false}>
      <PageHeader title="マイ勤怠" />
      <Stack spacing={2}>
        <Stack component="nav" aria-label="マイ勤怠の表示" direction="row" useFlexGap
          sx={{ borderBottom: 1, borderColor: 'divider', gap: 0.5, overflowX: 'auto' }}>
          {[
            { href: links.work, label: '勤務', description: '自分の勤務', active: !statements },
            { href: links.statements, label: '給与明細', description: '自分の給与明細', active: statements },
          ].map(tab => <Box component={Link} key={tab.label} href={tab.href} aria-label={tab.description}
            aria-current={tab.active ? 'page' : undefined} onClick={event => {
              if (tab.active && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) event.preventDefault();
            }} sx={{
              display: 'inline-flex', alignItems: 'center', flexShrink: 0,
              minHeight: designTokens.touch.button, px: 2, fontWeight: 500, textDecoration: 'none',
              borderBottom: '3px solid', borderColor: tab.active ? 'primary.main' : 'transparent',
              color: tab.active ? 'primary.main' : 'text.secondary', '&:hover': { bgcolor: 'action.hover' },
            }}>{tab.label}</Box>)}
        </Stack>
        {statements ? <MyStatements key={staffId} month={params.get('month') ?? undefined} /> : <>
          <Stack direction="row" useFlexGap justifyContent="flex-end" flexWrap="wrap">
            <AppButton LinkComponent={Link} href={'/app/shifts/my?month=' + shiftMonth} variant="text">勤務予定を確認</AppButton>
          </Stack>
          {!enabled && history}
          <WorkExplorer key={staffId} employee embedded DayPickerComponent={WorkCalendar} />
          {enabled && history}
        </>}
        <Box>
          <AppButton LinkComponent={Link} href={destinations.connector} variant="text">外部連携の確認・停止</AppButton>
        </Box>
      </Stack>
    </PageBody>
  </PageLayout>;
}
