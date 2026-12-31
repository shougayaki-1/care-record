import { afterEach, expect, it, vi } from 'vitest';
import { readDutyEstimate, saveDutyEstimate } from './dutyEstimate';

const ctx = vi.hoisted(() => ({
  session: vi.fn(async () => ({ organizationId: 'org', sessionId: 'a', actorId: 'worker' })),
  enabled: vi.fn(() => true), rpc: vi.fn(),
}));
vi.mock('@/features/attendance-v2/visit-duty/visitDutyPorts', () => ({ visitDutyEnabled: ctx.enabled }));
vi.mock('../../readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: ctx.session }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: ctx.rpc }) }));

const day = '2028-06-05';
const row = { day, declaration: '92000000-0000-4000-8000-000000000013', revision: 40, selection: 17,
  employerRef: '1'.repeat(64), workerRef: '2'.repeat(64), mode: 3, viewGrant: 15, submitGrant: 16,
  periods: [{ startSecond: 32400, endSecond: 54000 }], sourcePin: 'c'.repeat(64), pin: 'd'.repeat(64),
  version: null, startSecond: null, endSecond: null };
const saved = { ...row, version: 42, startSecond: 54000, endSecond: 61200, pin: 'e'.repeat(64) };
function form() {
  const input = new FormData();
  input.set('intent', 'record');
  input.set('start', '15:00');
  input.set('end', '17:00');
  return input;
}

afterEach(() => { vi.clearAllMocks(); });

it('keeps a six-hour partial day unresolved and restores it on withdrawal', async () => {
  ctx.rpc.mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: saved })
    .mockResolvedValueOnce({ data: saved }).mockResolvedValueOnce({ data: { ...row, version: 43 } });
  const first = await readDutyEstimate(day);
  expect(first?.view).toMatchObject({ confirmedSeconds: 21600, estimatedSeconds: null, predictedSeconds: null });
  const f = form();
  expect(await saveDutyEstimate(first!.selection, f)).toBe('invalid');
  f.set('onlyGap', 'yes');
  f.set('start', '14:59:59');
  expect(await saveDutyEstimate(first!.selection, f)).toBe('invalid');
  expect(ctx.rpc).toHaveBeenCalledTimes(1);
  f.set('start', '15:00');
  expect(await saveDutyEstimate(first!.selection, f)).toBe('saved');
  const second = await readDutyEstimate(day);
  expect(second?.view).toEqual({ canSubmit: true, day, startSecond: 54000, endSecond: 61200,
    confirmedSeconds: 21600, estimatedSeconds: 7200, predictedSeconds: 28800 });
  f.set('intent', 'withdraw');
  expect(await saveDutyEstimate(second!.selection, f)).toBe('saved');
  expect(ctx.rpc).toHaveBeenLastCalledWith('review_attendance_v2_duty_estimate', expect.objectContaining({
    p_action: 'withdraw', p_day: day, p_expected: saved.pin, p_only_gap: false,
  }));
});

it('refuses a stale or mixed scope and hides inconsistent source projections', async () => {
  ctx.enabled.mockReturnValueOnce(false);
  expect(await readDutyEstimate(day)).toBeNull();
  expect(ctx.rpc).not.toHaveBeenCalled();
  ctx.rpc.mockResolvedValueOnce({ data: { ...saved, startSecond: 53999 } })
    .mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: null });
  expect(await readDutyEstimate(day)).toBeNull();
  const initial = (await readDutyEstimate(day))!;
  const f = form();
  f.set('onlyGap', 'yes');
  ctx.session.mockResolvedValueOnce({ organizationId: 'org', sessionId: 'b', actorId: 'worker' });
  expect(await saveDutyEstimate(initial.selection, f)).toBe('changed');
  expect(ctx.rpc).toHaveBeenCalledTimes(2);
  expect(await saveDutyEstimate(initial.selection, f)).toBe('changed');
});
