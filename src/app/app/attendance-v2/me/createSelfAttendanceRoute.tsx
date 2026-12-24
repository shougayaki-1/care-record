import 'server-only';

import { notFound } from 'next/navigation';
import { readSelfAttendancePage, type SelfAttendancePageReads } from './readSelfAttendancePage';
import { SelfAttendancePageView } from './SelfAttendancePageView';

type SearchParams = Readonly<Record<string, string | string[] | undefined>>;

/** The actual page entry supplies the session-backed V2 read service. */
export function createSelfAttendanceRoute(reads: SelfAttendancePageReads) {
  return async function SelfAttendanceRoute({ searchParams }: { searchParams: Promise<SearchParams> }) {
    // No staff, actor, organization, feature flag or source versions are read from the URL.
    const { month, sourceDate } = await searchParams;
    const page = await readSelfAttendancePage(month, new Date(), reads, sourceDate);
    if (page.state === 'unavailable') notFound();
    return <SelfAttendancePageView page={page} />;
  };
}
