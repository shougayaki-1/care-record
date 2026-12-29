// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useMemo, useRef } from 'react';
import { ThemeProvider } from '@/components/ui/mui';
import { ShiftFetchStatus } from '@/components/shifts/ShiftFetchStatus';
import theme from '@/theme';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

type QueryResult = { data?: Array<{ id: string; name: string; user_id?: string | null }> | null; count?: number | null; error?: unknown };

const testState = vi.hoisted(() => ({
  clients: new Map<string, Deferred<{ data: Array<{ id: string; name: string }> }>>(),
  responses: { clients: [], staffs: [], shifts: [] } as Record<string, Array<QueryResult | Promise<QueryResult>>>,
}));

vi.mock('@/app/actions/shift', () => ({
  getShifts: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getShiftPatterns: vi.fn(),
}));
vi.mock('@/utils/shiftHelper', () => ({ convertToCalendarEvents: vi.fn(() => []) }));
vi.mock('@/utils/permissions', () => ({ checkShiftPermission: vi.fn(() => false) }));
vi.mock('@/lib/supabase', () => {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const response = () => {
      const queued = testState.responses[table]?.shift();
      if (queued) return Promise.resolve(queued);
      if (table === 'clients') return testState.clients.get(String(filters.organization_id))?.promise ?? Promise.resolve({ data: [] });
      if (table === 'staffs') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [], count: 0 });
    };
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (key: string, value: unknown) => {
        filters[key] = value;
        return query;
      },
      is: () => query,
      order: () => query,
      or: () => query,
    };
    query.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => response().then(resolve, reject);
    return query;
  };
  return { supabase: { from } };
});

import { useShiftData } from './useShiftData';
import { getShifts } from '@/app/actions/shift';

beforeEach(() => {
  testState.clients.clear();
  testState.responses = { clients: [], staffs: [], shifts: [] };
  vi.clearAllMocks();
  vi.mocked(getShifts).mockReset().mockResolvedValue({ ok: true, data: [] });
});
afterEach(cleanup);

const organization = (id: string) => ({ id, role: 'owner', effectivePermissions: { shifts: { edit: 'all' } } as never });

describe('useShiftData', () => {
  it('does not let master data from a former organization overwrite the current organization', async () => {
    const organizationA = organization('organization-a');
    const organizationB = organization('organization-b');
    const clientsA = deferred<{ data: Array<{ id: string; name: string }> }>();
    const clientsB = deferred<{ data: Array<{ id: string; name: string }> }>();
    testState.clients = new Map([
      ['organization-a', clientsA],
      ['organization-b', clientsB],
    ]);

    const { result, rerender } = renderHook(
      ({ currentOrg }) => useShiftData({
        currentOrg,
        userId: null,
        showToast: vi.fn(),
        calendarRef: { current: null },
        activeTab: 'fullCalendar',
        selectedStaffId: 'all',
        selectedClientId: 'all',
      }),
      { initialProps: { currentOrg: organizationA } },
    );

    act(() => {
      void result.current.fetchMasterData();
    });
    rerender({ currentOrg: organizationB });
    act(() => {
      void result.current.fetchMasterData();
    });

    await act(async () => {
      clientsB.resolve({ data: [{ id: 'client-b', name: 'Client B' }] });
      await clientsB.promise;
    });
    await waitFor(() => expect(result.current.clients).toEqual([{ id: 'client-b', name: 'Client B' }]));

    await act(async () => {
      clientsA.resolve({ data: [{ id: 'client-a', name: 'Client A' }] });
      await clientsA.promise;
    });
    expect(result.current.clients).toEqual([{ id: 'client-b', name: 'Client B' }]);
  });
});

function setup(activeTab: 'fullCalendar' | 'myShift' = 'fullCalendar') {
  const params = {
    currentOrg: organization('org'), userId: 'user', showToast: vi.fn(), calendarRef: { current: null },
    activeTab, selectedStaffId: 'all', selectedClientId: 'all',
  };
  return renderHook(() => useShiftData(params));
}

it.each(['clients', 'staffs'])('keeps master failure distinct when only %s fails and recovers on retry', async table => {
  testState.responses[table].push({ data: null, error: { message: 'private database detail' } });
  const { result } = setup('myShift');
  await act(async () => { await result.current.fetchMasterData(); });
  expect(result.current.masterDataStatus).toBe('error');
  await act(async () => { await result.current.fetchData(); });
  expect(getShifts).not.toHaveBeenCalled();
  testState.responses.staffs.push({ data: [{ id: 'me', name: 'Me', user_id: 'user' }], error: null });
  await act(async () => { await result.current.fetchMasterData(); });
  expect(result.current.masterDataStatus).toBe('success');
  await act(async () => { await result.current.fetchData(); });
  expect(getShifts).toHaveBeenCalledWith('org', expect.any(String), expect.any(String), { staffId: 'me' });
});

it('treats two empty master results as success', async () => {
  const { result } = setup();
  await act(async () => { await result.current.fetchMasterData(); });
  expect(result.current.masterDataStatus).toBe('success');
  expect(result.current.clients).toEqual([]);
  expect(result.current.staffs).toEqual([]);
});

it('does not turn count null with an error into zero and recovers with a successful zero', async () => {
  const { result } = setup();
  await act(async () => {});
  expect(result.current.unsyncedCountStatus).toBe('loading');
  expect(result.current.unsyncedCount).toBeNull();
  testState.responses.shifts.push({ count: 4, error: null }, { count: null, error: { message: 'private' } }, { count: 0, error: null });
  await act(async () => { await result.current.fetchUnsyncedCount(); });
  expect(result.current.unsyncedCount).toBe(4);
  await act(async () => { await result.current.fetchUnsyncedCount(); });
  expect(result.current.unsyncedCountStatus).toBe('error');
  expect(result.current.unsyncedCount).toBeNull();
  await act(async () => { await result.current.fetchUnsyncedCount(); });
  expect(result.current.unsyncedCountStatus).toBe('success');
  expect(result.current.unsyncedCount).toBe(0);
});

it.each(['master', 'count'] as const)('ignores older %s success and failure after a new request', async lane => {
  const { result } = setup();
  await act(async () => {});
  const table = lane === 'master' ? 'clients' : 'shifts';
  const fetch = () => lane === 'master' ? result.current.fetchMasterData() : result.current.fetchUnsyncedCount();
  const status = () => lane === 'master' ? result.current.masterDataStatus : result.current.unsyncedCountStatus;
  for (const oldResult of [{ data: [], count: 99, error: null }, { data: null, count: null, error: { message: 'old failure' } }]) {
    const old = deferred<QueryResult>();
    const latest = deferred<QueryResult>();
    testState.responses[table].push(old.promise, latest.promise);
    let oldRequest!: Promise<void>;
    let latestRequest!: Promise<void>;
    act(() => { oldRequest = fetch(); latestRequest = fetch(); });
    expect(status()).toBe('loading');
    await act(async () => { old.resolve(oldResult); await oldRequest; });
    expect(status()).toBe('loading');
    await act(async () => { latest.resolve({ data: [], count: 0, error: null }); await latestRequest; });
    expect(status()).toBe('success');
    if (lane === 'count') expect(result.current.unsyncedCount).toBe(0);
  }
});

it.each(['master', 'count'] as const)('keeps the latest %s error when an older success arrives last', async lane => {
  const { result } = setup();
  await act(async () => {});
  const old = deferred<QueryResult>();
  testState.responses[lane === 'master' ? 'clients' : 'shifts'].push(old.promise, { data: null, count: null, error: {} });
  const fetch = () => lane === 'master' ? result.current.fetchMasterData() : result.current.fetchUnsyncedCount();
  let pending!: Promise<void>;
  act(() => { pending = fetch(); });
  await act(async () => { await fetch(); });
  await act(async () => { old.resolve({ data: [], count: 0 }); await pending; });
  expect(lane === 'master' ? result.current.masterDataStatus : result.current.unsyncedCountStatus).toBe('error');
});

it('allows calendar browsing after master failure', async () => {
  testState.responses.clients.push({ data: null, error: {} });
  const { result } = setup();
  await act(async () => { await result.current.fetchMasterData(); await result.current.fetchData(); });
  expect(result.current.masterDataStatus).toBe('error');
  expect(getShifts).toHaveBeenCalled();
});

it.each([{ count: 9, error: null }, { count: null, error: {} }])('ignores a former organization count response: %j', async oldResponse => {
  const params = { userId: null, showToast: vi.fn(), calendarRef: { current: null }, activeTab: 'fullCalendar' as const, selectedStaffId: 'all', selectedClientId: 'all' };
  const { result, rerender } = renderHook(({ currentOrg }) => useShiftData({ ...params, currentOrg }), {
    initialProps: { currentOrg: organization('org-a') },
  });
  await act(async () => {});
  const old = deferred<QueryResult>();
  testState.responses.shifts.push(old.promise, { count: 2, error: null });
  let pending!: Promise<void>;
  act(() => { pending = result.current.fetchUnsyncedCount(); });
  rerender({ currentOrg: organization('org-b') });
  await act(async () => {});
  expect(result.current.unsyncedCount).toBeNull();
  await act(async () => { await result.current.fetchUnsyncedCount(); });
  await act(async () => { old.resolve(oldResponse); await pending; });
  expect(result.current.unsyncedCountStatus).toBe('success');
  expect(result.current.unsyncedCount).toBe(2);
});

it.each(['master', 'count'] as const)('handles rejected %s queries without completing successfully', async lane => {
  testState.responses[lane === 'master' ? 'clients' : 'shifts'].push(Promise.reject(new Error('network failure')));
  const { result } = setup();
  await act(async () => {
    if (lane === 'master') await result.current.fetchMasterData();
    else await result.current.fetchUnsyncedCount();
  });
  expect(lane === 'master' ? result.current.masterDataStatus : result.current.unsyncedCountStatus).toBe('error');
});

it('keeps sync count updates scoped and ignores older count queries after a confirmed sync result', async () => {
  const params = { userId: null, showToast: vi.fn(), calendarRef: { current: null }, activeTab: 'fullCalendar' as const, selectedStaffId: 'all', selectedClientId: 'all' };
  const { result, rerender } = renderHook(({ currentOrg }) => useShiftData({ ...params, currentOrg }), {
    initialProps: { currentOrg: organization('org-a') },
  });
  await act(async () => {});
  const previousScopeSetter = result.current.setUnsyncedCount;
  rerender({ currentOrg: organization('org-b') });
  await act(async () => {});
  const old = deferred<QueryResult>();
  testState.responses.shifts.push(old.promise);
  let pending!: Promise<void>;
  act(() => { pending = result.current.fetchUnsyncedCount(); });
  act(() => { previousScopeSetter(99); result.current.setUnsyncedCount(0); });
  await act(async () => { old.resolve({ count: 5, error: null }); await pending; });
  expect(result.current.unsyncedCountStatus).toBe('success');
  expect(result.current.unsyncedCount).toBe(0);
});

it.each(['master', 'count'] as const)('keeps the latest %s success when an older failure arrives last', async lane => {
  const { result } = setup();
  await act(async () => {});
  const old = deferred<QueryResult>();
  testState.responses[lane === 'master' ? 'clients' : 'shifts'].push(old.promise, { data: [], count: 0, error: null });
  const fetch = () => lane === 'master' ? result.current.fetchMasterData() : result.current.fetchUnsyncedCount();
  let pending!: Promise<void>;
  act(() => { pending = fetch(); });
  await act(async () => { await fetch(); });
  await act(async () => { old.resolve({ data: null, count: null, error: {} }); await pending; });
  expect(lane === 'master' ? result.current.masterDataStatus : result.current.unsyncedCountStatus).toBe('success');
  if (lane === 'count') expect(result.current.unsyncedCount).toBe(0);
});

const calendarRange = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2027-01-01T00:00:00Z') };
const calendarToast = vi.fn();

function ShiftCalendarReadHarness({ orgId, staffId = 'synthetic-staff' }: { orgId: string; staffId?: string }) {
  const currentOrg = useMemo(() => organization(orgId), [orgId]);
  const calendarRef = useRef(null);
  const { fetchData, shiftListFailure, retryShiftList, isFetching, events } = useShiftData({
    currentOrg, userId: null, showToast: calendarToast, calendarRef,
    activeTab: 'byStaff', selectedStaffId: staffId, selectedClientId: 'all',
  });
  return <ThemeProvider theme={theme}>
    <button type="button" onClick={() => void fetchData(false, calendarRange)}>合成のシフト取得</button>
    <ShiftFetchStatus
      masterStatus="success" countStatus="success" showCount={false}
      onRetryMaster={vi.fn()} onRetryCount={vi.fn()}
      shiftListFailure={shiftListFailure} onRetryShiftList={retryShiftList}
    />
    {!shiftListFailure && !isFetching && events.length === 0 && <p>予定はありません</p>}
  </ThemeProvider>;
}

it('separates a failed shift read from an empty result and retries the same organization, range and filter', async () => {
  vi.mocked(getShifts).mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '合成の読み込み失敗' } });
  render(<ShiftCalendarReadHarness orgId="org-a" />);
  fireEvent.click(screen.getByRole('button', { name: '合成のシフト取得' }));

  expect((await screen.findByRole('alert')).textContent).toContain('シフトを取得できませんでした');
  expect(screen.queryByText('予定はありません')).toBeNull();
  expect(screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBeNull();
  const retry = screen.getByRole('button', { name: 'シフトを再試行' });
  expect(getShifts).toHaveBeenCalledTimes(1);
  fireEvent.click(retry);
  expect(await screen.findByText('予定はありません')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(vi.mocked(getShifts).mock.calls).toEqual([
    ['org-a', calendarRange.start.toISOString(), calendarRange.end.toISOString(), { staffId: 'synthetic-staff' }],
    ['org-a', calendarRange.start.toISOString(), calendarRange.end.toISOString(), { staffId: 'synthetic-staff' }],
  ]);
});

it('offers only the existing explicit re-login flow for a typed session failure', async () => {
  vi.mocked(getShifts).mockResolvedValueOnce({ ok: false, error: { code: 'SESSION_EXPIRED', message: '合成ログインの期限切れ' } });
  render(<ShiftCalendarReadHarness orgId="org-a" />);
  fireEvent.click(screen.getByRole('button', { name: '合成のシフト取得' }));

  expect((await screen.findByRole('alert')).textContent).toContain('合成ログインの期限切れ');
  const recovery = screen.getByRole('button', { name: 'ログアウトしてやり直す' });
  expect(recovery.closest('form')?.getAttribute('action')).toBe('/api/auth/recover');
  expect(recovery.closest('form')?.getAttribute('method')).toBe('post');
  expect(screen.queryByRole('button', { name: 'シフトを再試行' })).toBeNull();
  expect(getShifts).toHaveBeenCalledTimes(1);
});

it('does not carry a failure across a staff filter switch or an old organization response', async () => {
  const old = deferred<Awaited<ReturnType<typeof getShifts>>>();
  vi.mocked(getShifts).mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '合成の閲覧エラー' } })
    .mockImplementationOnce(() => old.promise);
  const view = render(<ShiftCalendarReadHarness orgId="org-a" />);
  fireEvent.click(screen.getByRole('button', { name: '合成のシフト取得' }));
  expect(await screen.findByRole('button', { name: 'シフトを再試行' })).toBeTruthy();
  view.rerender(<ShiftCalendarReadHarness orgId="org-a" staffId="other-staff" />);
  expect(screen.queryByRole('button', { name: 'シフトを再試行' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: '合成のシフト取得' }));
  view.rerender(<ShiftCalendarReadHarness orgId="org-b" />);
  fireEvent.click(screen.getByRole('button', { name: '合成のシフト取得' }));
  await screen.findByText('予定はありません');
  await act(async () => { old.resolve({ ok: false, error: { code: 'SESSION_EXPIRED', message: '旧事業所の期限切れ' } }); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(getShifts).toHaveBeenCalledTimes(3);
});

// #765: isolated hook benchmark. Explicit fetches are a workload, not browser request counts.
it.runIf(process.env.SHIFT_RENDER_PROBE === '1')('measures shift reads and event conversions', { timeout: 60000 }, async () => {
  const { convertToCalendarEvents } = await import('@/utils/shiftHelper');
  const actual = await vi.importActual<typeof import('@/utils/shiftHelper')>('@/utils/shiftHelper');
  type Rows = Parameters<typeof convertToCalendarEvents>[0];
  type QueryRows = Extract<Awaited<ReturnType<typeof getShifts>>, { ok: true }>['data'];
  type Params = Parameters<typeof useShiftData>[0];
  const summary = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    expect(sorted).toHaveLength(30);
    return [sorted[14], sorted[28]].map(value => +value.toFixed(4));
  };
  const january = { start: new Date('2026-12-31T15:00Z'), end: new Date('2027-01-31T15:00Z') };
  const february = { start: january.end, end: new Date('2027-02-28T15:00Z') };
  const phaseNames = ['initial', 'tabs', 'month', 'staff', 'return'];
  const samples = new Map<string, { times: number[]; reads: number; conversions: number; hits: number }>();
  for (const size of [0, 50, 500]) {
    const fixtures = (range: typeof january): QueryRows => Array.from({ length: size }, (_, i) => {
      // The last shift overlaps the lower bound. Rows arrive in descending time order.
      const start = range.start.getTime() + (size - i - 1) * 60000 - 30000;
      return {
        id: range.start.toISOString() + '-' + i, organization_id: 'org', client_id: 'client',
        report_shifts: [], report_statuses: [],
        title: '合成予定', clients: { id: 'client', name: '合成' }, status: i % 7 ? 'scheduled' : 'cancelled',
        start_at: new Date(start).toISOString(), end_at: new Date(start + 3600000).toISOString(),
        cancel_reason: null, shift_staffs: [{ staff_id: i % 2 ? 'a' : 'b', staffs: { name: '合成担当' } }],
      };
    });
    const jan = fixtures(january);
    const feb = fixtures(february);
    for (let run = -1; run < 30; run++) {
      for (const reuse of run % 2 ? [true, false] : [false, true]) {
        let cache: { rows: Rows; list?: boolean; events: ReturnType<typeof convertToCalendarEvents> } | undefined;
        let conversions = 0;
        let hits = 0;
        let expected: QueryRows = [];
        vi.mocked(convertToCalendarEvents).mockImplementation((rows, list) => {
          if (reuse && cache && cache.list === list && cache.rows.length === rows.length
              && rows.every((row, i) => row === cache!.rows[i])) {
            hits++;
            return cache.events;
          }
          conversions++;
          const events = actual.convertToCalendarEvents(rows, list);
          if (reuse) cache = { rows, list, events };
          return events;
        });
        vi.mocked(getShifts).mockClear().mockImplementation(async (_, from, to, filter) => {
          cache = undefined; // No cross-read reuse, including same range and a different organization.
          const rows = from === january.start.toISOString() ? jan : feb;
          expected = rows.filter(row => row.start_at < to && row.end_at > from &&
            (!filter?.staffId || row.shift_staffs.some(s => s.staff_id === filter.staffId)));
          return { ok: true, data: expected };
        });
        const params: Params = { currentOrg: organization('org'), userId: 'user', showToast: vi.fn(),
          calendarRef: { current: null }, activeTab: 'fullCalendar', selectedStaffId: 'all', selectedClientId: 'all' };
        const hook = renderHook((props: Params) => useShiftData(props), { initialProps: params });
        await act(async () => { await hook.result.current.fetchMasterData(); });
        const fetch = async (range: typeof january) => {
          await act(async () => { await hook.result.current.fetchData(true, range); });
        };
        const phases = [
          () => fetch(january),
          async () => {
            hook.rerender({ ...params, activeTab: 'byStaff' });
            await fetch(january);
            hook.rerender(params);
            await fetch(january);
          },
          () => fetch(february),
          async () => {
            hook.rerender({ ...params, activeTab: 'byStaff', selectedStaffId: 'a' });
            await fetch(february);
          },
          async () => {
            hook.rerender(params);
            await fetch(january);
          },
        ];
        for (const [index, phase] of phases.entries()) {
          const readsBefore = vi.mocked(getShifts).mock.calls.length;
          hits = conversions = 0;
          const start = performance.now();
          await phase();
          const elapsed = performance.now() - start;
          expect(hook.result.current.shiftListFailure).toBeNull();
          expect(hook.result.current.events.map(event => event.id)).toEqual(expected.map(row => row.id));
          if (run < 0) continue;
          const key = [size, phaseNames[index], reuse ? 'reuse' : 'base'].join('/');
          const reads = vi.mocked(getShifts).mock.calls.length - readsBefore;
          const sample = samples.get(key) ?? { times: [], reads, conversions, hits };
          expect([reads, conversions, hits]).toEqual([sample.reads, sample.conversions, sample.hits]);
          sample.times.push(elapsed);
          samples.set(key, sample);
        }
        hook.unmount();
      }
    }
  }
  for (const [key, { times, ...counts }] of samples) console.info(JSON.stringify({ key, ...counts, ms: summary(times) }));

  // Isolate the waiting model from the real hook and the CPU comparison.
  const delay = () => new Promise<void>(resolve => setTimeout(resolve, 2));
  const timings: number[][] = [[], []];
  for (let run = -1; run < 30; run++) {
    for (const mode of run % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      if (mode) await Promise.all([delay(), delay()]);
      else { await delay(); await delay(); }
      if (run >= 0) timings[mode].push(performance.now() - start);
    }
  }
  console.info(JSON.stringify({ simulatedSerial: summary(timings[0]), simulatedParallel: summary(timings[1]) }));
});
