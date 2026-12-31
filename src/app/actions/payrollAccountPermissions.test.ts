import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readActionResult } from '@/utils/actionResult';
import { ExpectedActionError } from '@/utils/errors';
const mocks = vi.hoisted(() => ({ owner: vi.fn(), rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({
  assertOwner: mocks.owner,
  createSessionClient: vi.fn(async () => ({ rpc: mocks.rpc })),
}));
import { listPayrollAccountPermissions, savePayrollAccountPermission } from './payrollAccountPermissions';

const org = '93b00000-0000-4000-8000-000000000001';
const member = '93c00000-0000-4000-8000-000000000002';
const user = '93a00000-0000-4000-8000-000000000002';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.owner.mockResolvedValue({ userId: '93a00000-0000-4000-8000-000000000001' });
});

describe('payroll account permissions server actions', () => {
  it('reads only owner-authorized permission metadata using the session client', async () => {
    const rows = [{ membership_id: member, user_id: user, access_level: 'none', is_owner: false, is_available: true }];
    mocks.rpc.mockResolvedValue({ data: rows, error: null });
    await expect(readActionResult(listPayrollAccountPermissions(org))).resolves.toEqual(rows);
    expect(mocks.owner).toHaveBeenCalledWith(org);
    expect(mocks.rpc).toHaveBeenCalledWith('list_attendance_payroll_account_permissions', { p_org: org });
  });
  it('saves only an explicit requested level, with current and expected version included', async () => {
    mocks.rpc.mockResolvedValue({ data: 'read', error: null });
    await expect(readActionResult(savePayrollAccountPermission(org, member, 'none', 'read'))).resolves.toBe('read');
    expect(mocks.rpc).toHaveBeenCalledWith('set_attendance_payroll_account_permission', {
      p_org: org, p_membership: member, p_expected: 'none', p_next: 'read',
    });
  });
  it('does not query or mutate if ownership is not verified', async () => {
    mocks.owner.mockRejectedValue(new ExpectedActionError('FORBIDDEN', 'オーナー権限が必要です'));
    await expect(readActionResult(listPayrollAccountPermissions(org))).rejects.toThrow('オーナー権限');
    await expect(readActionResult(savePayrollAccountPermission(org, member, 'none', 'manage'))).rejects.toThrow('オーナー権限');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('reports authorization and stale edit rejection without a retry', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'payroll_permission_denied' } });
    await expect(readActionResult(savePayrollAccountPermission(org, member, 'read', 'manage'))).rejects.toThrow('管理することはできません');
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '40001', message: 'payroll_permission_changed' } });
    await expect(readActionResult(savePayrollAccountPermission(org, member, 'read', 'manage'))).rejects.toThrow('変更されています');
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  it('does not report a differing readback as success', async () => {
    mocks.rpc.mockResolvedValue({ data: 'none', error: null });
    await expect(readActionResult(savePayrollAccountPermission(org, member, 'read', 'manage'))).rejects.toThrow('処理に失敗しました');
  });
});
