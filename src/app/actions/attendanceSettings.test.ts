import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedActionError } from '@/utils/errors';
import { assertAttendanceAccess } from '@/features/attendance/access';
import { getAttendanceAccess, getAttendanceSettings, saveAttendanceSetting } from './attendanceSettings';

const mocks = vi.hoisted(() => ({ assertOwner: vi.fn(), assertOrgRole: vi.fn(), rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({
  assertOwner: mocks.assertOwner,
  assertOrgRole: mocks.assertOrgRole,
  createSessionClient: async () => ({ rpc: mocks.rpc }),
}));

const org = 'e7759000-3dd6-4b92-b427-00cd0fa531d3';
const member = 'e7759000-3dd6-4b92-b427-00cd0fa531d4';
const office = { version: 5, enabled: true, manualApproval: true, employerConfirmed: false };
const actual = { office, groups: [], staff: [], members: [] };

beforeEach(() => { vi.resetAllMocks(); });

describe('attendance settings actions', () => {
  it('rejects a nonowner before reading or writing even with valid input', async () => {
    mocks.assertOwner.mockRejectedValue(new ExpectedActionError('FORBIDDEN', '権限がありません。'));
    await expect(getAttendanceSettings(org)).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    await expect(saveAttendanceSetting(org, { kind: 'office', ...office })).resolves.toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('validates target scopes and rejects submitted actor identity', async () => {
    const bad = { kind: 'member' as const, id: member, version: 0, permissions: [], actor: member };
    await expect(saveAttendanceSetting(org, bad)).resolves.toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect(mocks.assertOwner).toHaveBeenCalledWith(org);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('uses the locked version and rereads the authorized state instead of echoing input', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: 4, error: null }).mockResolvedValueOnce({ data: actual, error: null });
    const result = await saveAttendanceSetting(org, { kind: 'office', ...office, version: 3, enabled: false });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'set_attendance_office', {
      p_org: org, p_version: 3, p_enabled: false, p_manual_approval: true, p_confirm_employer: false,
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'read_attendance_settings', { p_org: org });
    expect(result).toEqual({ ok: true, data: actual });
  });

  it('returns a safe conflict without a success payload or automatic retry', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '40001', message: 'private fixture' } });
    const result = await saveAttendanceSetting(org, { kind: 'member', id: member, version: 1, permissions: [] });
    expect(result).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });
    expect(JSON.stringify(result)).not.toContain('private fixture');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('checks the subject, never a menu hint, for a scoped operation', async () => {
    mocks.rpc.mockResolvedValue({ data: {
      staffId: null, enabled: true, manualApproval: true, owner: false, own: false, attendance: false,
      internal_approve: false, payroll_read: true, payroll_manage: false, any_payroll_manage: true,
      work_settings: false, payroll_settings: false,
    }, error: null });
    await expect(getAttendanceAccess(org)).resolves.toMatchObject({ ok: true, data: { any_payroll_manage: true } });
    await getAttendanceAccess(org, member);
    expect(mocks.rpc).toHaveBeenCalledWith('read_attendance_access', { p_org: org, p_staff: member });
    await expect(assertAttendanceAccess(org, member, 'payroll_manage')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(mocks.rpc).toHaveBeenLastCalledWith('read_attendance_access', { p_org: org, p_staff: member });
  });
});
