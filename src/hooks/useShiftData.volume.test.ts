// @vitest-environment jsdom
// #758: characterize observed differences. No Supabase endpoint or real data.
import { act, cleanup, renderHook } from '@testing-library/react';
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import type { ShiftListSource } from '@/features/shifts/adapters';
import type { Database } from '@/types/database.generated';
import { FULL_PERMISSIONS } from '@/utils/permissions';

const mocks = vi.hoisted(() => ({ session: vi.fn(), actor: vi.fn(), permissions: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({
  createSessionClient: mocks.session, assertShiftPermission: mocks.actor, getEffectivePermissions: mocks.permissions,
}));
vi.mock('@/utils/supabase/audit', () => ({ recordAuditEvent: vi.fn() }));
vi.mock('@/utils/log', () => ({ logError: vi.fn(), serializeError: vi.fn() }));
vi.mock('@/app/actions/shifts/internal', () => ({}));
vi.mock('@/app/actions/shifts/googleSyncInternal', () => ({}));
vi.mock('@/app/actions/shift', async () => ({
  getShifts: (await import('@/app/actions/shifts/crud')).getShifts,
  getShiftPatterns: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from(table: string) {
      const query = {
        select: () => query, eq: () => query, is: () => query, order: () => query, or: () => query,
        then: (resolve: (result: unknown) => void) =>
          resolve({ data: table === 'staffs' ? [{ id: 'me', name: '担当', user_id: 'user' }] : [], count: 0 }),
      };
      return query;
    },
  },
}));
import { useShiftData } from './useShiftData';

const start = '2026-12-31T15:00:00.000Z';
const end = '2027-01-31T15:00:00.000Z';
const range = { start: new Date(start), end: new Date(end) };
function shift(id: string, direct = false, segment = false, client = 'other'): ShiftListSource {
  return {
    id, organization_id: 'org', client_id: client, title: id, status: 'published', cancel_reason: null,
    start_at: '2027-01-15T01:00:00.000Z', end_at: '2027-01-15T02:00:00.000Z',
    clients: null, report_shifts: [], updated_at: null,
    shift_staffs: direct ? [{ staff_id: 'me', staffs: null }] : [],
    shift_segments: segment ? [{
      id: id+'-segment', service_type_id: null, start_at: '2027-01-15T01:00:00.000Z', end_at: '2027-01-15T02:00:00.000Z',
      shift_segment_staffs: [{ staff_id: 'me', staff_role_id: null }],
    }] : [],
  };
}
const rows: ShiftListSource[] = [
  { ...shift('A', true, true), status: 'cancelled', start_at: '2027-01-31T14:30:00.000Z', end_at: '2027-01-31T16:00:00.000Z' },
  shift('B', false, true), shift('C'), shift('D', true), shift('E', false, false, 'assigned'), shift('F', true),
  { ...shift('G', true), start_at: '2026-12-31T14:30:00.000Z', end_at: '2026-12-31T16:00:00.000Z' },
];
const outside = [
  { ...shift('X', true), start_at: '2026-12-31T14:00:00.000Z', end_at: start },
  { ...shift('Y', true), start_at: end, end_at: '2027-01-31T16:00:00.000Z' },
];
type Mode = 'all' | 'assigned' | 'myShift' | 'byStaff';
let clientSequence = 0;
const measurements: number[][] = [];
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function setup(mode: Mode, source: ShiftListSource[], limit = Infinity) {
  const scope: 'all' | 'assigned' = mode === 'all' ? 'all' : 'assigned';
  const org = {
    id: 'org', role: 'member',
    effectivePermissions: { ...FULL_PERMISSIONS, shifts: { ...FULL_PERMISSIONS.shifts, view: scope } },
  };
  const state = {
    source, limit, reads: 0, failed: false, received: '', readMs: 0, actionMs: 0,
    afterSnapshot: () => {},
  };
  mocks.actor.mockResolvedValue({ userId: 'user', isOwner: false, staffId: 'me', clientIds: ['assigned'] });
  mocks.permissions.mockResolvedValue({ permissions: org.effectivePermissions });
  const client = createClient<Database>('https://fixture.invalid', 'fixture', {
    auth: { storageKey: 'fixture-shift-' + ++clientSequence, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async input => {
      const begin = performance.now();
      state.reads++;
      const params = new URL(String(input)).searchParams;
      const staff = params.get('staff_filter.staff_id')?.slice(3);
      const selected = [...state.source, ...outside].filter(row =>
        row.start_at < params.get('start_at')!.slice(3) && row.end_at > params.get('end_at')!.slice(3)
        && (!staff || row.shift_staffs.some(s => s.staff_id === staff)
          || row.shift_segments.some(s => s.shift_segment_staffs.some(t => t.staff_id === staff))))
        .sort((a, b) => b.start_at.localeCompare(a.start_at))
        .slice(0, state.limit);
      state.received = selected.map(r => r.id).join('');
      const response = state.failed
        ? new Response(JSON.stringify({ message: 'fixture error' }), { status: 400 })
        : Response.json(selected);
      state.afterSnapshot();
      state.readMs = performance.now() - begin;
      return response;
    } },
  });
  mocks.session.mockResolvedValue(client);
  const { result } = renderHook(() => useShiftData({
    currentOrg: org, userId: 'user', showToast: vi.fn(), calendarRef: { current: null },
    activeTab: mode === 'all' || mode === 'assigned' ? 'fullCalendar' : mode,
    selectedStaffId: mode === 'byStaff' ? 'me' : 'all', selectedClientId: 'all',
  }));
  await act(async () => { await result.current.fetchMasterData(); });
  async function read(retry = false) {
    const before = state.reads;
    const begin = performance.now();
    await act(async () => {
      if (retry) await result.current.retryShiftList();
      else await result.current.fetchData(false, range);
      state.actionMs = performance.now() - begin;
    });
    const elapsed = performance.now() - begin;
    expect(state.reads - before).toBe(1);
    if (!result.current.shiftListFailure) measurements.push([state.readMs, state.actionMs, elapsed]);
    const action = result.current.rawShifts.map(s => s.id);
    const calendar = result.current.events.map(event => event.id);
    expect(new Set(action).size).toBe(action.length);
    expect(new Set(calendar).size).toBe(calendar.length);
    return { received: state.received, action: action.join(''), calendar: calendar.join(''), failure: Boolean(result.current.shiftListFailure) };
  }
  return { state, read };
}

// Independently listed business sets, before simulating the response ceiling.
// B is segment-only. The current hook drops B on its final staff filter.
it.each(['all', 'assigned', 'myShift', 'byStaff'] as const)('compares capped and complete %s lists', async mode => {
  const filtered = mode === 'myShift' || mode === 'byStaff';
  const { state, read } = await setup(mode, []);
  for (const count of [0, 2, 3, 4, 7]) {
    state.source = rows.slice(0, count);
    const ids = 'ABCDEFG'.slice(0, count);
    const expected = filtered ? ids.replace(/[CE]/g, '') : mode === 'assigned' ? ids.replace('C', '') : ids;
    for (const limit of [Infinity, 3]) {
      state.limit = limit;
      const received = (filtered ? expected : ids).slice(0, limit);
      const action = mode === 'assigned' ? received.replace('C', '') : received;
      const observed = await read();
      expect(observed).toEqual({ received, action, calendar: filtered ? action.replace('B', '') : action, failure: false });
      if (limit === Infinity) expect(observed.action).toBe(expected);
      expect(await read()).toEqual(observed);
    }
  }
  // Also exercise each boundary after staff/client filtering, with no unrelated rows.
  const direct = rows.map(row => ({ ...row, shift_staffs: [{ staff_id: 'me', staffs: null }] }));
  for (const count of [0, 2, 3, 4, 7]) {
    state.source = direct.slice(0, count);
    for (const limit of [Infinity, 3]) {
      state.limit = limit;
      const expected = 'ABCDEFG'.slice(0, Math.min(count, limit));
      expect(await read()).toEqual({ received: expected, action: expected, calendar: expected, failure: false });
    }
  }
});

it('distinguishes ordering among ties from duplicates and checks the segment-only minimum', async () => {
  const { state, read } = await setup('assigned', rows.slice(0, 4), 3);
  expect((await read()).action).toBe('AB');
  state.source = [rows[0], rows[1], rows[3], rows[2]];
  expect((await read()).action).toBe('ABD');
  const mine = await setup('myShift', [rows[1]]);
  expect(await mine.read()).toEqual({ received: 'B', action: 'B', calendar: '', failure: false });
});

it('keeps a single simulated snapshot and distinguishes a failed read from an incomplete success', async () => {
  const { state, read } = await setup('all', rows.slice(0, 2));
  state.afterSnapshot = () => { state.source = rows.slice(0, 3); };
  expect((await read()).calendar).toBe('AB');
  state.afterSnapshot = () => { state.source = [rows[0], { ...rows[1], end_at: start, start_at: outside[0].start_at }, rows[2]]; };
  expect((await read()).calendar).toBe('ABC');
  state.afterSnapshot = () => {};
  state.failed = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(await read()).toMatchObject({ action: 'ABC', calendar: 'ABC', failure: true });
  state.failed = false;
  expect(await read(true)).toEqual({ received: 'AC', action: 'AC', calendar: 'AC', failure: false });
});

afterAll(() => {
  if (!process.env.SHIFT_LIST_TIMINGS) return;
  for (const [i, name] of ['stub', 'throughFetchData', 'throughReact'].entries()) {
    const sorted = measurements.map(sample => sample[i]).sort((a, b) => a - b);
    console.info(name, sorted.length, sorted[Math.ceil(sorted.length * 0.5) - 1], sorted[Math.ceil(sorted.length * 0.95) - 1]);
  }
});
