'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { z } from 'zod';

const date = z.union([z.literal(''), z.iso.date()]);
const preferencesSchema = z.object({
  version: z.literal(1),
  filterClientId: z.string().min(1).max(100),
  filterStatus: z.enum(['all', 'pending', 'approved', 'remanded']),
  startDate: date,
  endDate: date,
  onlyPending: z.boolean(),
  order: z.enum(['asc', 'desc']),
  orderBy: z.enum(['start_at', 'client_name']),
  isCurrentMonth: z.boolean(),
});
type Preferences = z.infer<typeof preferencesSchema>;
type Filters = Preferences & { filterShiftId: string | null; protectedExportScope: boolean };
type Options = { userId: string | null; organizationId?: string; clients?: readonly { id: string }[] };

function currentMonthDates() {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === 'year')!.value);
  const month = Number(parts.find((part) => part.type === 'month')!.value);
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  return { startDate: `${prefix}-01`, endDate: `${prefix}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}` };
}

function defaults(isExportView: boolean): Filters {
  return {
    version: 1, filterClientId: 'all', filterStatus: isExportView ? 'approved' : 'all',
    startDate: currentMonthDates().startDate, endDate: '', onlyPending: false,
    order: 'desc', orderBy: 'start_at', isCurrentMonth: false, filterShiftId: null, protectedExportScope: false,
  };
}

function restore(key: string): Preferences | undefined {
  try {
    const parsed = preferencesSchema.safeParse(JSON.parse(window.localStorage.getItem(key) ?? 'null'));
    return parsed.success ? parsed.data : undefined;
  } catch { return undefined; }
}

function resolveFilters(params: URLSearchParams, saved: Preferences | undefined, isExportView: boolean, clients?: readonly { id: string }[]): Filters | undefined {
  const filters = { ...defaults(isExportView), ...saved };
  filters.protectedExportScope = isExportView && params.getAll('exportScope').length === 1 && params.get('exportScope') === 'restored';
  if (params.has('clientId')) filters.filterClientId = params.get('clientId') || 'all';
  // The roster only gates a specifically requested client. Never replace a
  // saved or linked selection with an all-client search while it is unavailable.
  if (filters.filterClientId !== 'all') {
    if (clients === undefined) return;
    // On an export screen a disappearing target must never widen the output
    // to every client. Keep it visibly unresolved until the user reselects.
    if (!filters.protectedExportScope && !clients.some((client) => client.id === filters.filterClientId)) filters.filterClientId = 'all';
  }
  if (params.has('recordStatus')) {
    filters.filterStatus = preferencesSchema.shape.filterStatus.safeParse(params.get('recordStatus')).data ?? defaults(isExportView).filterStatus;
    // A single-status link must not inherit a saved pending-only switch.
    filters.onlyPending = false;
  }
  if (params.has('status')) {
    filters.onlyPending = params.get('status') === 'unapproved';
    if (filters.onlyPending) filters.filterStatus = 'all';
  }
  if (params.get('period') === 'current_month') {
    filters.isCurrentMonth = true;
    if (!params.has('status')) filters.onlyPending = false;
  } else if (params.has('from') || params.has('to') || params.has('status') || params.has('recordStatus')) {
    filters.isCurrentMonth = false;
  }
  if (filters.isCurrentMonth) Object.assign(filters, currentMonthDates());
  else {
    const pendingEntry = !isExportView && (params.get('status') === 'unapproved' || params.get('recordStatus') === 'pending');
    if (pendingEntry && !saved) filters.startDate = '';
    if (params.has('from')) filters.startDate = date.safeParse(params.get('from')).data ?? defaults(isExportView).startDate;
    if (params.has('to')) filters.endDate = date.safeParse(params.get('to')).data ?? '';
  }
  // Both work modes may explicitly share this exact list filter. Keep the
  // independent export default (approved) for the standalone export entry.
  // Legacy saved preferences with both conditions prioritize pending-only.
  if (filters.onlyPending) filters.filterStatus = 'all';
  if (params.has('order')) filters.order = preferencesSchema.shape.order.safeParse(params.get('order')).data ?? 'desc';
  if (params.has('orderBy')) filters.orderBy = preferencesSchema.shape.orderBy.safeParse(params.get('orderBy')).data ?? 'start_at';
  filters.filterShiftId = params.get('shiftId') || null;
  return filters;
}

function queryFor(filters: Filters, isExportView: boolean) {
  // Include empty dates and default/false values so reload and history cannot
  // reinterpret an explicit cleared value as a missing preference.
  const params = new URLSearchParams({
    clientId: filters.filterClientId, recordStatus: filters.filterStatus,
    from: filters.startDate, to: filters.endDate,
    status: filters.onlyPending ? 'unapproved' : 'all', order: filters.order, orderBy: filters.orderBy,
  });
  if (filters.filterShiftId) params.set('shiftId', filters.filterShiftId);
  if (filters.isCurrentMonth) params.set('period', 'current_month');
  if (isExportView) params.set('view', 'export');
  if (isExportView && filters.protectedExportScope) params.set('exportScope', 'restored');
  return params.toString();
}

export function useReportFilters({ userId, organizationId, clients }: Options) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const isExportView = searchParams.get('view') === 'export';
  const identity = userId && organizationId ? `${userId}:${organizationId}` : '';
  const key = identity ? `care-record-report-filters:v1:${identity}:${isExportView ? 'export' : 'list'}` : '';
  const [state, setState] = useState<{ key: string; identity: string; query: string; filters: Filters }>(() => ({
    key: '', identity: '', query: '', filters: defaults(isExportView),
  }));
  const ready = !!key && state.key === key && (state.filters.filterClientId === 'all' || clients !== undefined);
  const filters = ready ? state.filters : defaults(isExportView);
  const canonicalQuery = queryFor(filters, isExportView);
  const synchronized = ready && (state.query === query || canonicalQuery === query);
  const replaceTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!key) return;
    if (state.key === key && state.query === query) return;
    // Our own replace acknowledges the existing state; do not restore again or
    // issue a second search. External navigation (including Back/Forward) resolves anew.
    const ownReplace = state.key === key && queryFor(state.filters, isExportView) === query;
    const identityChanged = !!state.identity && state.identity !== identity;
    const params = new URLSearchParams(identityChanged ? (isExportView ? 'view=export' : '') : query);
    const resolved = ownReplace ? state.filters : resolveFilters(params, restore(key), isExportView, clients);
    if (!resolved) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore external URL/storage after hydration and workspace resolution.
    setState({ key, identity, query, filters: resolved });
  }, [key, identity, query, isExportView, clients, state]);

  useEffect(() => {
    if (!synchronized) return;
    try {
      // Parsing projects the allowed fields: no shift ID, selections, results or PHI.
      window.localStorage.setItem(key, JSON.stringify(preferencesSchema.parse(filters)));
    } catch { /* Storage may be blocked or full; URL filters remain usable. */ }
    if (canonicalQuery === query) return;
    const timer = window.setTimeout(() => {
      replaceTimer.current = null;
      router.replace(`/app/reports?${canonicalQuery}`, { scroll: false });
    }, 0);
    replaceTimer.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (replaceTimer.current === timer) replaceTimer.current = null;
    };
  }, [synchronized, key, filters, canonicalQuery, query, router]);

  const cancelCanonicalReplace = () => {
    if (replaceTimer.current !== null) window.clearTimeout(replaceTimer.current);
    replaceTimer.current = null;
  };
  const update = (patch: Partial<Filters>) => {
    setState((previous) => ({ ...previous, filters: { ...previous.filters, ...patch } }));
  };
  const pendingPatch = (pending: boolean) => pending && !filters.isCurrentMonth && filters.startDate === currentMonthDates().startDate && !filters.endDate ? { startDate: '' } : {};

  return {
    ...filters, ready: synchronized, isExportView,
    switchMode: (exportView: boolean) => {
      // A user can switch immediately after editing a filter, before its
      // scheduled canonical replace. Do not let that replace undo the mode.
      cancelCanonicalReplace();
      router.push(`/app/reports?${queryFor(filters, exportView)}`);
    },
    cancelCanonicalReplace,
    reportReturnToken: synchronized && searchParams.getAll('reportReturn').length === 1 ? searchParams.get('reportReturn') : null,
    setFilterClientId: (filterClientId: string) => update({ filterClientId, protectedExportScope: false }),
    setFilterStatus: (filterStatus: string) => update({ filterStatus: preferencesSchema.shape.filterStatus.parse(filterStatus), ...pendingPatch(filterStatus === 'pending') }),
    setReviewStatus: (value: string) => value === 'unapproved'
      ? update({ filterStatus: 'all', onlyPending: true, ...pendingPatch(true) })
      : update({ filterStatus: preferencesSchema.shape.filterStatus.parse(value), onlyPending: false, ...pendingPatch(value === 'pending') }),
    setStartDate: (startDate: string) => update({ startDate, isCurrentMonth: false }),
    setEndDate: (endDate: string) => update({ endDate, isCurrentMonth: false }),
    setOnlyPending: (onlyPending: boolean) => update({ onlyPending, ...pendingPatch(onlyPending) }),
    setOrder: (order: 'asc' | 'desc') => update({ order }),
    setOrderBy: (orderBy: string) => update({ orderBy: preferencesSchema.shape.orderBy.parse(orderBy) }),
    resetFilters: () => update(defaults(isExportView)),
  };
}
