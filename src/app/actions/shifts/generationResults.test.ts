import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedActionError } from '@/utils/errors';
const mocks = vi.hoisted(() => ({ permission: vi.fn(), from: vi.fn(), save: vi.fn(), log: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ assertShiftPermission: mocks.permission, createSessionClient: async () => ({ from: mocks.from }) }));
vi.mock('./internal', () => ({ saveGeneratedShiftAtomic: mocks.save }));
vi.mock('@/utils/log', () => ({ logError: mocks.log, serializeError: (error: { message: string }) => ({ message: error.message }) }));
import { generateShiftsForMonth, previewShiftsForMonth } from './generation';
const privateDetail = 'private_column 権限 SQL';
function query(data: unknown, error: unknown = null) {
  const q = { select: vi.fn(() => q), eq: vi.fn(() => q), is: vi.fn(() => q), not: vi.fn(() => q), gte: vi.fn(() => q), lte: vi.fn(() => q),
    then: (resolve: (value: { data: unknown; error: unknown }) => void) => Promise.resolve({ data, error }).then(resolve) };
  return q;
}
beforeEach(() => { vi.resetAllMocks(); mocks.permission.mockResolvedValue({ userId: 'actor' }); });
describe('generation failure and empty results', () => {
  it.each([previewShiftsForMonth, generateShiftsForMonth])('does not replace failed pattern reads with zero generated shifts', async action => {
    mocks.from.mockImplementation(table => query(table === 'shifts' ? [] : null, table === 'shift_patterns' ? { message: privateDetail } : null));
    const result = await action('org', '2026-10');
    expect(result).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
    expect(JSON.stringify(result)).not.toContain(privateDetail);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.log).toHaveBeenCalledWith('[db:action.shift-generation.patterns]', { organizationId: undefined, code: 'DATABASE_ERROR' });
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain(privateDetail);
  });
  it('stops before looking up patterns when existing-shift lookup fails', async () => {
    mocks.from.mockReturnValue(query(null, { message: privateDetail }));
    await expect(generateShiftsForMonth('org', '2026-10')).resolves.toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('shifts');
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('keeps genuinely empty patterns as successful zero work', async () => {
    mocks.from.mockReturnValue(query([]));
    await expect(previewShiftsForMonth('org', '2026-10')).resolves.toEqual({ ok: true, data: { total: 0, details: [], occurrences: [] } });
    await expect(generateShiftsForMonth('org', '2026-10')).resolves.toMatchObject({ ok: true, data: { count: 0, failed: 0 } });
  });
  it('returns permission and validation states before any DB query', async () => {
    mocks.permission.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', 'この操作を行う権限がありません'));
    await expect(generateShiftsForMonth('org', '2026-10')).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    await expect(generateShiftsForMonth('org', '2026-13')).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('shows only real JST occurrence dates and times from the same recurrence as formal generation', async () => {
    const weekly = { id: 'weekly', title: '定期訪問', start_time: '09:00:00', end_time: '10:00:00',
      rrule: 'FREQ=WEEKLY;BYDAY=MO', effective_from: '2026-10-12', effective_until: '2026-10-19',
      client_id: 'client', shift_pattern_segments: [], shift_pattern_staffs: [] };
    const monthly = { ...weekly, id: 'monthly', title: '夜勤', start_time: '22:00:00', end_time: '06:00:00',
      rrule: 'FREQ=MONTHLY;BYDAY=-1SA', effective_from: '2026-10-31', effective_until: '2026-10-31' };
    mocks.from.mockImplementation(table => query(table === 'shifts' ? [] : [weekly, monthly]));
    const result = await previewShiftsForMonth('org', '2026-10');
    expect(result).toEqual({ ok: true, data: {
      total: 3, details: [
        { title: '定期訪問', count: 2, isOvernight: false },
        { title: '夜勤', count: 1, isOvernight: true },
      ], occurrences: [
        { key: 'weekly::2026-10-12', day: '2026-10-12', title: '定期訪問',
          startAt: '2026-10-12T00:00:00.000Z', endAt: '2026-10-12T01:00:00.000Z', isOvernight: false },
        { key: 'weekly::2026-10-19', day: '2026-10-19', title: '定期訪問',
          startAt: '2026-10-19T00:00:00.000Z', endAt: '2026-10-19T01:00:00.000Z', isOvernight: false },
        { key: 'monthly::2026-10-31', day: '2026-10-31', title: '夜勤',
          startAt: '2026-10-31T13:00:00.000Z', endAt: '2026-10-31T21:00:00.000Z', isOvernight: true },
      ],
    } });
    expect(mocks.permission).toHaveBeenCalledExactlyOnceWith('org', 'view', { requireAllScope: true });
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('shift_patterns');
    expect(mocks.save).not.toHaveBeenCalled();
    await generateShiftsForMonth('org', '2026-10');
    expect(mocks.save.mock.calls.map(([, payload]) => [payload.startAt, payload.endAt]))
      .toEqual([
        ['2026-10-12T00:00:00.000Z', '2026-10-12T01:00:00.000Z'],
        ['2026-10-19T00:00:00.000Z', '2026-10-19T01:00:00.000Z'],
        ['2026-10-31T13:00:00.000Z', '2026-10-31T21:00:00.000Z'],
      ]);
  });
  it('groups only failed occurrences by service date and preserves the successful dates', async () => {
    const pattern = { id: 'pattern', start_time: '10:00:00', end_time: '11:00:00', rrule: 'FREQ=DAILY;COUNT=12',
      title: '定期訪問', client_id: 'client', shift_pattern_segments: [], shift_pattern_staffs: [] };
    mocks.from.mockImplementation(table => query(table === 'shifts' ? [] : [pattern]));
    const reason = '勤務上限を超えています';
    const denied = '原本に紐付いています';
    mocks.save.mockImplementation(async (_id, input) => {
      const day = new Date(input.startAt).getUTCDate();
      if (day === 1 || day === 11) throw new ExpectedActionError('VALIDATION_ERROR', reason);
      if (day === 12) throw new ExpectedActionError('FORBIDDEN', denied);
    });
    const result = await generateShiftsForMonth('org', '2026-10');
    expect(result).toMatchObject({ ok: true, data: {
      count: 9, failed: 3, failureReasons: [reason, denied],
      failureDetails: [{ reason, dates: ['2026-10-01', '2026-10-11'] }, { reason: denied, dates: ['2026-10-12'] }],
    } });
    expect(mocks.log).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(pattern.title);
  });
  it('counts partial failures and logs private details without returning them', async () => {
    const pattern = { id: 'pattern', start_time: '10:00:00', end_time: '11:00:00', rrule: 'FREQ=DAILY;COUNT=2',
      title: '定期訪問', client_id: 'client', shift_pattern_segments: [], shift_pattern_staffs: [] };
    mocks.from.mockImplementation(table => query(table === 'shifts' ? [] : [pattern]));
    mocks.save.mockRejectedValueOnce(new Error(privateDetail)).mockResolvedValueOnce(undefined);
    const result = await generateShiftsForMonth('org', '2026-10');
    expect(result).toMatchObject({ ok: true, data: { count: 1, failed: 1, failureReasons: ['処理に失敗しました。時間をおいて再度お試しください。'] } });
    expect(JSON.stringify(result)).not.toContain(privateDetail);
    expect(mocks.log).toHaveBeenCalledWith('Generate Shift DB Error', { organizationId: 'org', reason: { message: privateDetail } });
  });
});
