import { z } from 'zod';
import { buildRecordPath } from '@/utils/recordNavigation';
import { destinations, listLocation, personalStatementMonth } from '../navigation';
import { payrollHref, payrollLocation } from '../payroll/location';
import type { WorkDay } from './contract';
import { monthOf } from './format';

type Source = Pick<WorkDay['sources'][number], 'kind' | 'recordId' | 'clientId' | 'origin'>;
type Params = Pick<URLSearchParams, 'get' | 'getAll'>;
const origins = ['self', 'personal', 'work', 'payroll'] as const;
const date = z.iso.date();
const id = z.uuid();

// Rebuild a known route from display coordinates only. Never follow a URL
// supplied in a record form, or carry a search, grant, draft or batch back.
export function sourceReturnHref(params: Params): string | null {
  const from = origins.find(key => key === params.get('fromWork'));
  if (!from || params.getAll('fromWork').length !== 1) return null;
  if (from === 'payroll') {
    const scope = payrollLocation(params);
    return scope.row && scope.day ? payrollHref(scope) : null;
  }
  if (['start', 'end', 'day', 'staff', 'view'].some(key => params.getAll(key).length > 1)) return null;
  const day = params.get('day');
  const start = params.get('start');
  const end = params.get('end');
  if (!day || !date.safeParse(day).success) return null;
  const query = new URLSearchParams({ day });
  if (start !== null || end !== null) {
    if (!start || !end || !date.safeParse(start).success || !date.safeParse(end).success
      || day < start || day >= end || Date.parse(end) - Date.parse(start) > 62 * 86_400_000) return null;
    query.set('start', start);
    query.set('end', end);
  }
  if (from === 'work') {
    if (!id.safeParse(params.get('staff')).success) return null;
    const work = listLocation(destinations.work, params);
    for (const [key, value] of new URLSearchParams(work?.split('?')[1])) query.set(key, value);
  } else {
    const closingMonth = personalStatementMonth(params);
    if (closingMonth !== undefined) query.set('statementMonth', closingMonth);
  }
  const view = params.get('view');
  if (view === 'list' || view === 'calendar') query.set('view', view);
  return destinations[from] + '?' + query;
}

function returnQuery(day: string, returnHref: string) {
  const [path, search] = returnHref.split('?');
  const from = origins.find(key => destinations[key] === path);
  const query = new URLSearchParams();
  if (!from) return query;
  const params = new URLSearchParams(search);
  params.set('fromWork', from);
  params.set(from === 'payroll' ? 'payrollDay' : 'day', day);
  const location = sourceReturnHref(params);
  if (!location) return query;
  query.set('fromWork', from);
  for (const [key, value] of new URLSearchParams(location.split('?')[1])) {
    if (from !== 'payroll' || key.startsWith('payroll')) query.set(key, value);
  }
  return query;
}

// Recalculation reads and writes the same day, but its return must also retain
// the closing range, mode and any originating payroll row. Reuse the existing
// display-only coordinates; never accept a free-form return URL.
export function workRecalculationHref(day: string, returnHref: string) {
  const query = returnQuery(day, returnHref);
  return query.get('fromWork') === 'work' ? destinations.recalculation + '?' + query : null;
}

export function staffAttendanceHref(day: string, returnHref: string) {
  const query = returnQuery(day, returnHref);
  return query.get('fromWork') === 'work' ? '/app/staff/attendance?' + query : null;
}

// The authorized readWork projection is the only source of record IDs. A
// continuation can open last month's original while returning to today's row.
export function workSourceHref(source: Source, day: string, returnHref: string) {
  const { kind, recordId, clientId, origin } = source;
  if (!recordId || !id.safeParse(recordId).success || !date.safeParse(day).success) return null;
  const query = returnQuery(day, returnHref);
  if (kind === 'visit') {
    return clientId && id.safeParse(clientId).success
      ? buildRecordPath(clientId, { reportId: recordId, ...Object.fromEntries(query) }) : null;
  }
  if (kind !== 'internal' || clientId || !date.safeParse(origin ?? day).success) return null;
  query.set('month', monthOf(origin ?? day));
  return '/app/internal-work?' + query + '#internal-' + recordId;
}

export function reportSourceReturn({ clientId, reportId, draftKey }: {
  clientId: string; reportId: string; draftKey: string;
}) {
  const { pathname, search } = window.location;
  if (pathname !== '/app/record/' + clientId || ![clientId, reportId, draftKey].every(v => id.safeParse(v).success)) return null;
  const params = new URLSearchParams(search);
  if (params.has('shiftId') || params.getAll('reportId').length !== 1 || params.get('reportId') !== reportId
    || params.getAll('draftKey').length !== 1 || params.get('draftKey') !== draftKey) return null;
  return sourceReturnHref(params);
}
