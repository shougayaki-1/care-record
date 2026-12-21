import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@/types/database.generated';
import { ExpectedActionError } from '@/utils/errors';
import { assertOrgPermission, createSessionClient } from '@/utils/supabase/auth';
import { readWeeklyComparisonSources } from './weeklyComparisonSources';

vi.mock('@/utils/supabase/auth', () => ({ assertOrgPermission: vi.fn(), createSessionClient: vi.fn() }));

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const input = { organizationId: id(9000), targetMonth: '2027-01', weekStartsOn: 1 };
const fullStart = '2026-12-27T15:00:00.000Z';
const fullEnd = '2027-01-31T15:00:00.000Z';
const staffId = id(9002);
const staffLink = { staff_id: staffId, staff: { id: staffId } };
const continuing = {
  id: id(1), start_at: '2026-12-27T14:30:00Z', end_at: '2026-12-27T15:30:00Z',
  shift_staffs: [staffLink], shift_segments: [],
};
const segment = { id: id(2), start_at: continuing.start_at, end_at: continuing.end_at, shift_segment_staffs: [staffLink] };

function page(rows: unknown[], count = rows.length) {
  return Response.json(rows, { headers: { 'Content-Range': rows.length ? `0-${rows.length - 1}/${count}` : `*/${count}` } });
}

function useFixture(answer: (url: URL) => Response) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (request, init) => {
    const url = new URL(request instanceof Request ? request.url : request.toString());
    expect(url.origin).toBe('http://127.0.0.1:1');
    expect(url.pathname.startsWith('/rest/v1/')).toBe(true);
    expect(new Headers(init?.headers).get('prefer')).toBe('count=exact');
    return answer(url);
  });
  vi.mocked(createSessionClient).mockResolvedValue(createClient<Database>('http://127.0.0.1:1', 'synthetic-test-key', {
    global: { fetch }, auth: { autoRefreshToken: false, persistSession: false },
  }));
  return fetch;
}

beforeEach(() => {
  vi.stubEnv('APP_ENV', 'staging');
  vi.stubEnv('WEEKLY_COMPARISON_SOURCE_ENABLED', 'true');
  vi.mocked(assertOrgPermission).mockResolvedValue({ userId: id(9001), isOwner: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function seconds(value: string) { return Date.parse(value) / 1_000; }

async function readShadow() {
  const result = await readWeeklyComparisonSources(input);
  if (result.status !== 'shadow-only') throw new Error(`Expected shadow sources, got ${result.status}`);
  return result;
}

describe('internal weekly source adapter (#280)', () => {
  it('uses the real query builder for authorized, half-open whole JST weeks and includes a continuing row', async () => {
    const queries: URL[] = [];
    useFixture(url => {
      queries.push(url);
      return page(url.pathname.endsWith('/shifts') ? [continuing] : []);
    });
    const result = await readShadow();
    expect(assertOrgPermission).toHaveBeenCalledExactlyOnceWith(input.organizationId, 'reports');
    expect(createSessionClient).toHaveBeenCalledTimes(1);
    expect(result.display).toEqual({ startSecond: seconds('2026-12-31T15:00:00Z'), endSecond: seconds(fullEnd) });
    expect(result.required).toEqual({ startSecond: seconds(fullStart), endSecond: seconds(fullEnd) });
    expect(result.inputState).toEqual({ plan: 'needs-normalization', actual: 'needs-normalization' });
    expect(result.plan).toMatchObject({ status: 'fetched', rows: [continuing], pages: [{ requestedAfter: null, nextCursor: null }] });
    expect(queries).toHaveLength(3);
    for (const url of queries) {
      expect(url.searchParams.get('end_at')).toBe(`gt.${fullStart}`);
      expect(url.searchParams.get('start_at')).toBe(`lt.${fullEnd}`);
      expect(url.searchParams.get('deleted_at')).toBe('is.null');
      expect(url.searchParams.get('order')).toBe('id.asc');
      expect(url.searchParams.get('limit')).toBe('200');
    }
    const shifts = queries.find(url => url.pathname.endsWith('/shifts'))!.searchParams;
    const reports = queries.find(url => url.pathname.endsWith('/reports'))!.searchParams;
    const internalWork = queries.find(url => url.pathname.endsWith('/internal_work_records'))!.searchParams;
    expect(shifts.get('organization_id')).toBe(`eq.${input.organizationId}`);
    expect(shifts.get('status')).toBe('neq.cancelled');
    expect(shifts.get('select')).toContain('shift_segment_staffs(staff_id,staff:staffs(id))');
    expect(reports.get('clients.organization_id')).toBe(`eq.${input.organizationId}`);
    expect(reports.get('status')).toBe('in.(pending,approved,remanded)');
    expect(reports.get('select')).not.toContain('report_values');
    expect(internalWork.get('organization_id')).toBe(`eq.${input.organizationId}`);
  });

  it('uses explicit Sunday week start without a local timezone or a phantom week', async () => {
    useFixture(() => page([]));
    const result = await readWeeklyComparisonSources({ ...input, weekStartsOn: 0 });
    expect(result).toMatchObject({ status: 'shadow-only', required: {
      startSecond: seconds('2026-12-26T15:00:00Z'), endSecond: seconds('2027-02-06T15:00:00Z'),
    } });
  });

  it('keeps actual denial/failure separate from explicitly empty plan and other actual sources', async () => {
    useFixture(url => url.pathname.endsWith('/reports')
      ? Response.json({ code: '42501', message: 'synthetic denial details' }, { status: 403 }) : page([]));
    const result = await readShadow();
    expect(result.plan).toMatchObject({ status: 'fetched', rows: [], pages: [{ requestedAfter: null, nextCursor: null }] });
    expect(result.actual.reports).toEqual({ status: 'forbidden' });
    expect(result.actual.internalWork).toMatchObject({ status: 'fetched', rows: [] });
    expect(result.inputState).toEqual({ plan: 'needs-normalization', actual: 'incomplete' });
  });

  it('uses visible segment assignments rather than the shift-level rollup', async () => {
    const segmented = { ...continuing, shift_staffs: [], shift_segments: [segment] };
    useFixture(url => page(url.pathname.endsWith('/shifts') ? [segmented] : []));
    expect((await readShadow()).plan).toMatchObject({ status: 'fetched', rows: [segmented] });
  });

  it.each([
    ['a hidden joined shift staff', { ...continuing, shift_staffs: [{ ...staffLink, staff: null }] }, 'unresolved-staff'],
    ['an empty shift assignment', { ...continuing, shift_staffs: [] }, 'unresolved-staff'],
    ['a foreign key inconsistent with the joined staff', { ...continuing, shift_staffs: [{ ...staffLink, staff_id: id(9003) }] }, 'unresolved-staff'],
    ['an incomplete segment despite a known shift staff', { ...continuing, shift_segments: [{ ...segment, shift_segment_staffs: [] }] }, 'unresolved-staff'],
    ['a reversed shift interval', { ...continuing, end_at: continuing.start_at }, 'input-interval'],
    ['a timestamp without an explicit offset', { ...continuing, start_at: '2026-12-27T14:30:00' }, 'input-interval'],
    ['an invalid segment start', { ...continuing, shift_segments: [{ ...segment, start_at: null }] }, 'input-interval'],
    ['a returned row ending at the exclusive window start', { ...continuing, end_at: fullStart }, 'input-interval'],
  ] as const)('fails closed for %s without returning rows', async (_, row, reason) => {
    useFixture(url => page(url.pathname.endsWith('/shifts') ? [row] : []));
    expect((await readShadow()).plan).toEqual({ status: 'failed', reason });
  });

  it('discards an incomplete report feed without turning it into no work or affecting the internal feed', async () => {
    const visitedReport = { id: id(1), start_at: continuing.start_at, end_at: continuing.end_at, report_actual_staffs: [staffLink, { ...staffLink, staff: null }] };
    const internal = { id: id(3), start_at: continuing.start_at, end_at: continuing.end_at, staff_id: staffId, staff: { id: staffId } };
    useFixture(url => {
      if (url.pathname.endsWith('/reports')) return page([visitedReport]);
      if (url.pathname.endsWith('/internal_work_records')) return page([internal]);
      return page([]);
    });
    const result = await readShadow();
    expect(result.plan).toMatchObject({ status: 'fetched', rows: [] });
    expect(result.actual.reports).toEqual({ status: 'failed', reason: 'unresolved-staff' });
    expect(result.actual.internalWork).toMatchObject({ status: 'fetched', rows: [internal] });
    expect(result.inputState).toEqual({ plan: 'needs-normalization', actual: 'incomplete' });
  });

  it('rejects unresolved internal work even when the report feed is complete', async () => {
    const report = { id: id(1), start_at: continuing.start_at, end_at: continuing.end_at, report_actual_staffs: [staffLink] };
    const internal = { id: id(3), start_at: continuing.start_at, end_at: continuing.end_at, staff_id: staffId, staff: null };
    useFixture(url => {
      if (url.pathname.endsWith('/reports')) return page([report]);
      if (url.pathname.endsWith('/internal_work_records')) return page([internal]);
      return page([]);
    });
    const result = await readShadow();
    expect(result.actual.reports).toMatchObject({ status: 'fetched', rows: [report] });
    expect(result.actual.internalWork).toEqual({ status: 'failed', reason: 'unresolved-staff' });
    expect(result.inputState.actual).toBe('incomplete');
  });

  it('uses exact counts and an advancing keyset, including a terminal probe after a full page', async () => {
    const first = Array.from({ length: 200 }, (_, index) => ({ ...continuing, id: id(index + 1) }));
    const shiftQueries: (string | null)[] = [];
    useFixture(url => {
      if (!url.pathname.endsWith('/shifts')) return page([]);
      const cursor = url.searchParams.get('id');
      shiftQueries.push(cursor);
      return cursor === null ? page(first) : page([]);
    });
    const result = await readShadow();
    expect(shiftQueries).toEqual([null, `gt.${id(200)}`]);
    expect(result.plan).toMatchObject({ status: 'fetched', rows: first, pages: [
      { requestedAfter: null, nextCursor: id(200) }, { requestedAfter: id(200), nextCursor: null },
    ] });
  });

  it.each([
    ['truncation', () => page([{ id: id(1) }], 201)],
    ['duplicate or non-monotonic page', () => page([{ id: id(2) }, { id: id(1) }])],
    ['absent count', () => Response.json([])],
  ])('does not turn %s into an empty or complete source', async (_, answer) => {
    useFixture(url => url.pathname.endsWith('/shifts') ? answer() : page([]));
    expect((await readShadow()).plan).toEqual({ status: 'failed', reason: 'pagination' });
  });

  it('discards the first page when the next page disappears or its count drifts', async () => {
    const first = Array.from({ length: 200 }, (_, index) => ({ id: id(index + 1) }));
    useFixture(url => !url.pathname.endsWith('/shifts') || url.searchParams.has('id') ? page([]) : page(first, 201));
    expect((await readShadow()).plan).toEqual({ status: 'failed', reason: 'pagination' });
  });

  it('does not return the first page if a visible assignment on the terminal page is unresolved', async () => {
    const first = Array.from({ length: 200 }, (_, index) => ({ ...continuing, id: id(index + 1) }));
    useFixture(url => {
      if (!url.pathname.endsWith('/shifts')) return page([]);
      return url.searchParams.has('id') ? page([{ ...continuing, id: id(201), shift_staffs: [] }]) : page(first, 201);
    });
    const result = await readShadow();
    expect(result.plan).toEqual({ status: 'failed', reason: 'unresolved-staff' });
    expect(result.inputState).toEqual({ plan: 'incomplete', actual: 'needs-normalization' });
  });

  it('bounds each source without attempting the next page', async () => {
    const first = Array.from({ length: 200 }, (_, index) => ({ id: id(index + 1) }));
    const fetch = useFixture(url => url.pathname.endsWith('/shifts') ? page(first, 2001) : page([]));
    expect((await readShadow()).plan).toEqual({ status: 'failed', reason: 'row-limit' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each(['production', 'local', ''])('makes no authorization call or read outside staging (%s)', async env => {
    vi.stubEnv('APP_ENV', env);
    expect(await readWeeklyComparisonSources(input)).toEqual({ status: 'disabled' });
    expect(assertOrgPermission).not.toHaveBeenCalled();
    expect(createSessionClient).not.toHaveBeenCalled();
  });

  it('defaults off in staging and rejects invalid input without auth or query', async () => {
    vi.stubEnv('WEEKLY_COMPARISON_SOURCE_ENABLED', '');
    expect(await readWeeklyComparisonSources(input)).toEqual({ status: 'disabled' });
    vi.stubEnv('WEEKLY_COMPARISON_SOURCE_ENABLED', 'true');
    for (const invalid of [{ targetMonth: '2027-13' }, { targetMonth: '27-01' }, { weekStartsOn: 7 }, { organizationId: 'invalid' }]) {
      expect(await readWeeklyComparisonSources({ ...input, ...invalid })).toEqual({ status: 'invalid-input' });
    }
    expect(assertOrgPermission).not.toHaveBeenCalled();
    expect(createSessionClient).not.toHaveBeenCalled();
  });

  it('does not start a query for non-owner or a denied session', async () => {
    vi.mocked(assertOrgPermission).mockResolvedValueOnce({ userId: id(9001), isOwner: false });
    expect(await readWeeklyComparisonSources(input)).toEqual({ status: 'forbidden' });
    vi.mocked(assertOrgPermission).mockRejectedValueOnce(new ExpectedActionError('SESSION_EXPIRED', 'synthetic session expired'));
    expect(await readWeeklyComparisonSources(input)).toEqual({ status: 'forbidden' });
    expect(createSessionClient).not.toHaveBeenCalled();
  });
});
