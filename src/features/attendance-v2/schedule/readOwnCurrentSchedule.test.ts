import { beforeEach, describe, expect, it, vi } from 'vitest';

const doubles = vi.hoisted(() => ({ context: vi.fn(), actor: vi.fn(), client: vi.fn(), runtime: vi.fn() }));
vi.mock('../access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: doubles.runtime }));
vi.mock('../access/selfReadContext', () => ({ readAttendanceV2SelfContext: doubles.context }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: doubles.actor, createSessionClient: doubles.client }));

import { readOwnAttendanceV2CurrentSchedule } from './readOwnCurrentSchedule';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const organizationId = uuid(1), actorId = uuid(2), staffId = uuid(3), other = uuid(4);
const window = { organizationId, fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01' };
const authorized = { status: 'available-context', organizationId, actorId, staffId, mode: 'formal',
  projection: 'current', modeVersion: 8, grantVersion: 11 } as const;
const unavailable = { status: 'unavailable' };
const activeWorkspace = { actorId, organizationId, readCurrent: async () => ({ actorId, organizationId }) };
const readSelected = (input = window) => readOwnAttendanceV2CurrentSchedule(input, activeWorkspace);
const row = {
  id: uuid(10), organization_id: organizationId,
  start_at: '2028-02-29T20:00:00+09:00', end_at: '2028-02-29T22:00:00+09:00', status: 'published',
  shift_staffs: [{ staff_id: staffId }],
  shift_segments: [{
    id: uuid(11), start_at: '2028-02-29T20:30:00+09:00', end_at: '2028-02-29T21:05:00+09:00',
    shift_segment_staffs: [{ staff_id: staffId }],
  }],
};

function client(result: { error: unknown; data: unknown; count: number | null }) {
  const chain = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
  };
  const from = vi.fn().mockReturnValue(chain);
  doubles.client.mockResolvedValue({ from });
  return { chain, from };
}

beforeEach(() => {
  vi.resetAllMocks();
  doubles.context.mockResolvedValue(authorized);
  doubles.runtime.mockReturnValue(true);
  doubles.actor.mockResolvedValue({ id: actorId });
});

describe('V2 self current-schedule read through the existing session RLS', () => {
  it('never starts a data read on invalid selection, OFF, mismatched actor or non-formal context', async () => {
    await expect(readSelected({ ...window, fromDateJst: '2028-02-30' }))
      .resolves.toStrictEqual(unavailable);
    expect(doubles.context).not.toHaveBeenCalled();
    for (const context of [unavailable, { ...authorized, mode: 'comparison' }, { ...authorized, staffId: other, actorId: other }]) {
      doubles.context.mockResolvedValue(context);
      await expect(readSelected()).resolves.toStrictEqual(unavailable);
    }
    doubles.context.mockResolvedValue(authorized);
    await expect(readOwnAttendanceV2CurrentSchedule(window, {
      actorId: other, organizationId, readCurrent: async () => ({ actorId: other, organizationId }),
    })).resolves.toStrictEqual(unavailable);
    expect(doubles.client).not.toHaveBeenCalled();
  });

  it('never starts the shifts SELECT when OFF arrives during admission, session auth, or client setup', async () => {
    const read = client({ data: [row], error: null, count: 1 });
    const stopRuntime = () => doubles.runtime.mockReturnValue(false);
    doubles.context.mockImplementationOnce(async () => { stopRuntime(); return authorized; });
    await expect(readSelected()).resolves.toStrictEqual(unavailable);
    expect(doubles.actor).not.toHaveBeenCalled();

    doubles.runtime.mockReturnValue(true);
    doubles.actor.mockImplementationOnce(async () => { stopRuntime(); return { id: actorId }; });
    await expect(readSelected()).resolves.toStrictEqual(unavailable);
    expect(doubles.client).not.toHaveBeenCalled();

    doubles.runtime.mockReturnValue(true);
    doubles.client.mockImplementationOnce(async () => { stopRuntime(); return { from: read.from }; });
    await expect(readSelected()).resolves.toStrictEqual(unavailable);
    expect(read.from).not.toHaveBeenCalled();
  });

  it('requests current visibility only and returns own segments, separately labelled from original and formal schedule', async () => {
    const data = [row, { ...row, id: uuid(20), status: 'cancelled',
      shift_segments: [{ ...row.shift_segments[0], id: uuid(21) }] }];
    const read = client({ data, error: null, count: 2 });
    const outcome = await readOwnAttendanceV2CurrentSchedule(window, {
      actorId, organizationId, readCurrent: async () => ({ actorId, organizationId }),
    });
    expect(read.from).toHaveBeenCalledExactlyOnceWith('shifts');
    expect(read.chain.select).toHaveBeenCalledWith(expect.not.stringMatching(/client|report|name|role|title|cancel_reason/), { count: 'exact' });
    expect(read.chain.eq.mock.calls).toStrictEqual([
      ['organization_id', organizationId], ['shift_staffs.staff_id', staffId],
      ['shift_segments.shift_segment_staffs.staff_id', staffId],
    ]);
    expect(read.chain.lt).toHaveBeenCalledWith('start_at', '2028-02-29T15:00:00.000Z');
    expect(read.chain.gt).toHaveBeenCalledWith('end_at', '2028-01-31T15:00:00.000Z');
    expect(read.chain.in).toHaveBeenCalledExactlyOnceWith('status', ['published', 'cancelled']);
    expect(read.chain.is).toHaveBeenCalledWith('deleted_at', null);
    expect(read.chain.limit).toHaveBeenCalledWith(41, { referencedTable: 'shift_segments' });
    expect(doubles.context.mock.calls).toStrictEqual([
      [{ organizationId, projection: 'current' }], [{ organizationId, projection: 'current' }],
    ]);
    expect(outcome).toStrictEqual({
      status: 'visible-current-plan',
      window: { fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01' },
      shifts: ['current-plan', 'cancelled'].map((status, index) => ({
        key: `schedule-${index}`, status, segments: [{ startAt: row.shift_segments[0].start_at, endAt: row.shift_segments[0].end_at }],
      })),
      originalPublished: 'unavailable', formalScheduledTime: 'unavailable', advanceDesignation: 'unavailable',
      completeness: 'visible-own-current-rows-only',
    });
    expect(JSON.stringify(outcome)).not.toContain('00000000-');
  });

  it('holds all rows if count, schema, scope or own nested segment proof is incomplete', async () => {
    for (const data of [
      { count: null, data: [row] },
      { count: 2, data: [row] },
      { count: 401, data: [row] },
      { count: 1, data: [{ ...row, organization_id: other }] },
      { count: 1, data: [{ ...row, status: 'draft' }] },
      { count: 1, data: [{ ...row, shift_staffs: [{ staff_id: other }] }] },
      { count: 1, data: [{ ...row, shift_segments: [] }] },
      { count: 1, data: [{ ...row, shift_segments: [{ ...row.shift_segments[0], shift_segment_staffs: [] }] }] },
      { count: 1, data: [{ ...row, shift_segments: [{ ...row.shift_segments[0], shift_segment_staffs: [{ staff_id: other }] }] }] },
      { count: 1, data: [{ ...row, accidental_client_name: 'must-not-expose' }] },
      { count: 1, data: [{ ...row, shift_segments: Array.from({ length: 41 }, (_, i) =>
        ({ ...row.shift_segments[0], id: uuid(30 + i) })) }] },
    ]) {
      client({ ...data, error: null });
      await expect(readSelected()).resolves.toStrictEqual(unavailable);
    }
  });

  it('holds legacy parent-only or sub-millisecond leaves without guessing an assignment or rounding time', async () => {
    for (const affected of [
      { ...row, shift_segments: [] },
      { ...row, shift_segments: [{ ...row.shift_segments[0], start_at: '2028-02-29T20:30:00.000001+09:00' }] },
      { ...row, start_at: '2028-02-29T20:00:00.000001+09:00' },
    ]) {
      client({ data: [affected], count: 1, error: null });
      await expect(readSelected()).resolves.toStrictEqual(unavailable);
    }
  });

  it('discards the captured calendar after self grant, member, or state generation changes', async () => {
    for (const after of [unavailable, { ...authorized, modeVersion: 9 }, { ...authorized, grantVersion: 12 },
      { ...authorized, staffId: other }, { ...authorized, actorId: other }, { ...authorized, organizationId: other }]) {
      doubles.context.mockResolvedValueOnce(authorized).mockResolvedValueOnce(after);
      client({ data: [row], error: null, count: 1 });
      await expect(readSelected()).resolves.toStrictEqual(unavailable);
    }
  });

  it('discards confirmed rows if the saved workspace or actor changes during the read, without following the new selection', async () => {
    for (const refreshed of [null, { actorId, organizationId: other }, { actorId: other, organizationId }]) {
      const repo = client({ data: [row], error: null, count: 1 });
      const readCurrent = vi.fn(async () => {
        expect(repo.from).toHaveBeenCalledExactlyOnceWith('shifts');
        expect(doubles.context).toHaveBeenCalledTimes(2);
        return refreshed;
      });
      await expect(readOwnAttendanceV2CurrentSchedule(window, { actorId, organizationId, readCurrent }))
        .resolves.toStrictEqual(unavailable);
      expect(readCurrent).toHaveBeenCalledTimes(1);
      expect(repo.chain.eq).toHaveBeenCalledWith('organization_id', organizationId);
      expect(repo.chain.eq).not.toHaveBeenCalledWith('organization_id', other);
      doubles.context.mockClear();
    }
  });

  it('does not expose valid read rows if the supplemental runtime switch stops during the final workspace check', async () => {
    client({ data: [row], count: 1, error: null });
    const readCurrent = vi.fn(async () => {
      doubles.runtime.mockReturnValue(false);
      return { actorId, organizationId };
    });
    await expect(readOwnAttendanceV2CurrentSchedule(window, { actorId, organizationId, readCurrent }))
      .resolves.toStrictEqual(unavailable);
    expect(readCurrent).toHaveBeenCalledTimes(1);
    expect(doubles.runtime.mock.invocationCallOrder.at(-1)).toBeGreaterThan(readCurrent.mock.invocationCallOrder[0]);
    expect(doubles.runtime).toHaveLastReturnedWith(false);
  });

  it('does not treat RLS-visible emptiness as certified absence or a historical version', async () => {
    client({ data: [], count: 0, error: null });
    await expect(readSelected()).resolves.toMatchObject({
      status: 'visible-current-plan', shifts: [], completeness: 'visible-own-current-rows-only',
      originalPublished: 'unavailable', formalScheduledTime: 'unavailable',
    });
    client({ data: [], count: 0, error: { message: 'must not return DB internals' } });
    await expect(readSelected()).resolves.toStrictEqual(unavailable);
  });
});
