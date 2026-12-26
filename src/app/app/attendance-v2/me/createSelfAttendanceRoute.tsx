import 'server-only';

import { notFound } from 'next/navigation';
import { readSelfAttendancePage, type SelfAttendancePageReads } from './readSelfAttendancePage';
import { SelfAttendancePageView } from './SelfAttendancePageView';
import { OwnLeavePageView, projectOwnLeaveView } from './OwnLeavePageView';
import { resolveSelfAttendanceSourceDay } from './selfAttendanceMonth';

type SearchParams = Readonly<Record<string, string | string[] | undefined>>;

/** The actual page entry supplies the session-backed V2 read service. */
export function createSelfAttendanceRoute(reads: SelfAttendancePageReads) {
  return async function SelfAttendanceRoute({ searchParams }: { searchParams: Promise<SearchParams> }) {
    // No staff, actor, organization, feature flag or source versions are read from the URL.
    const { month, sourceDate, view } = await searchParams;
    if (view === 'leave') {
      // Use the same authenticated month snapshot/head recheck, but do not
      // probe working-day or verified-month navigation admissions for leave.
      const page = await readSelfAttendancePage(month, new Date(), {
        resolveCurrentSelfScope: reads.resolveCurrentSelfScope,
        readScopedPeriod: reads.readScopedPeriod,
        recheckScopedPeriod: reads.recheckScopedPeriod,
        recheckCurrentSelfScope: reads.recheckCurrentSelfScope,
      });
      if (page.state === 'unavailable') notFound();
      return <OwnLeavePageView month={page.month} view={projectOwnLeaveView(page.view)} />;
    }
    const page = await readSelfAttendancePage(month, new Date(), reads, sourceDate);
    if (page.state === 'unavailable') notFound();
    return <SelfAttendancePageView page={page} refreshSourceDate={resolveSelfAttendanceSourceDay(sourceDate, page.month.period)} />;
  };
}
