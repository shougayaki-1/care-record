import { describe, expect, it, vi } from 'vitest';
import { ownManualWorkspacePin, readOwnActualsDayReturn, readOwnManualDayReturn } from './ownDayReturn';
import type { AttendanceV2SelfContextResult } from '@/features/attendance-v2/access/selfReadContext';
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: vi.fn(), createSessionClient: vi.fn() }));
const id = (n: number) => '31100000-0000-4000-8000-' + String(n).padStart(12, '0');
const workspace = { actorId: id(1), organizationId: id(2), sessionId: id(3) };
const pin = ownManualWorkspacePin(workspace);
const day = '2028-02-29';
const context: AttendanceV2SelfContextResult = {
  status: 'available-context', actorId: workspace.actorId, organizationId: workspace.organizationId,
  staffId: id(4), mode: 'formal', projection: 'current', modeVersion: 1, grantVersion: 2,
};
function ports() {
  return { permitted: vi.fn(() => true), workspace: vi.fn(async (): Promise<unknown> => workspace),
    context: vi.fn(async (): Promise<AttendanceV2SelfContextResult> => context) };
}
describe('same-day self navigation after independently authorized manual entry', () => {
  it('rechecks the source session and current grant on the independent verified-month path', async () => {
    const admission = { month: '2028-02', modeVersion: 2, grantVersion: 3 };
    const p = { permitted: () => true, readWorkspace: vi.fn(async () => workspace), readAdmission: vi.fn(async () => admission) };
    p.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, sessionId: id(9) });
    expect(await readOwnActualsDayReturn(day, pin!, p)).toEqual({ state: 'scope-changed' });
    expect(p.readAdmission).toHaveBeenCalledExactlyOnceWith(workspace.organizationId, '2028-02-01');
    p.readAdmission.mockResolvedValueOnce(admission).mockResolvedValueOnce({ ...admission, grantVersion: 4 });
    expect(await readOwnActualsDayReturn(day, pin!, p)).toEqual({ state: 'unavailable' });
  });
  it('requires identical independent current context and pinned actor/org/session; produces only month/date', async () => {
    const p = ports();
    expect(await readOwnManualDayReturn(day, pin, p)).toEqual({
      state: 'available', href: '/app/attendance-v2/me?month=2028-02&sourceDate=2028-02-29',
    });
    expect(p.context.mock.calls).toEqual([[{ organizationId: workspace.organizationId, projection: 'current' }],
      [{ organizationId: workspace.organizationId, projection: 'current' }]]);
    expect(p.workspace).toHaveBeenCalledTimes(3);
  });
  it.each(['actorId', 'organizationId', 'sessionId'] as const)('does not consume a changed %s or reveal an old scope', async field => {
    const p = ports();
    p.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, [field]: id(9) });
    expect(await readOwnManualDayReturn(day, pin, p)).toEqual({ state: 'scope-changed' });
    expect(p.context).toHaveBeenCalledTimes(1);
  });
  it('never derives own-current permission or a date from denial, wrong projection, or changed grant', async () => {
    for (const second of [{ ...context, grantVersion: 3 }, { ...context, staffId: id(6) },
      { ...context, mode: 'comparison' as const }, { status: 'unavailable' as const }]) {
      const p = ports();
      p.context.mockResolvedValueOnce(context).mockResolvedValueOnce(second);
      expect(await readOwnManualDayReturn(day, pin, p)).toEqual({ state: 'unavailable' });
    }
    const p = ports();
    p.context.mockResolvedValue({ status: 'unavailable' });
    expect(await readOwnManualDayReturn(day, pin, p)).toEqual({ state: 'unavailable' });
    expect(p.context).toHaveBeenCalledTimes(1);
  });
  it('OFF, missing source proof, invalid day do not read new data', async () => {
    const p = ports();
    p.permitted.mockReturnValueOnce(false);
    expect(await readOwnManualDayReturn(day, pin, p)).toEqual({ state: 'scope-changed' });
    expect(await readOwnManualDayReturn('2028-02-30', pin, p)).toEqual({ state: 'unavailable' });
    expect(await readOwnManualDayReturn(day, null, p)).toEqual({ state: 'unavailable' });
    expect(p.context).not.toHaveBeenCalled();
    expect(p.workspace).not.toHaveBeenCalled();
  });
});
