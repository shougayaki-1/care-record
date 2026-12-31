// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const actions = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn() }));
vi.mock('@/app/actions/payrollAccountPermissions', () => ({
  listPayrollAccountPermissions: actions.list,
  savePayrollAccountPermission: actions.save,
}));
import { PayrollAccountPermissions } from './PayrollAccountPermissions';
import type { AccountProfile } from './types';
const org = '93b00000-0000-4000-8000-000000000001';
const member = '93c00000-0000-4000-8000-000000000002';
const user = '93a00000-0000-4000-8000-000000000002';
const accounts: AccountProfile[] = [{ id: user, name: '職員A', email: 'fixture@example.invalid', role: 'member', roles: [], status: 'active' }];
const rows = (level: 'none' | 'read' | 'manage') => ({ ok: true, data: [{ membership_id: member, user_id: user, access_level: level, is_owner: false, is_available: true }] });
beforeEach(() => { vi.resetAllMocks(); });
afterEach(cleanup);

async function open(level: 'none' | 'read' | 'manage') {
  actions.list.mockResolvedValue(rows(level));
  render(<PayrollAccountPermissions orgId={org} accounts={accounts} />);
  const choice = await screen.findByLabelText('アカウント');
  fireEvent.change(choice, { target: { value: member } });
  expect((screen.getByLabelText('給与権限の種類') as HTMLSelectElement).value).toBe(level);
}
describe('payroll permission settings', () => {
  it('grants then re-reads; separately revokes then re-reads', async () => {
    await open('none');
    actions.save.mockResolvedValue({ ok: true, data: 'manage' });
    actions.list.mockResolvedValue(rows('manage'));
    fireEvent.change(screen.getByLabelText('給与権限の種類'), { target: { value: 'manage' } });
    fireEvent.click(screen.getByRole('button', { name: '給与権限を保存' }));
    await screen.findByText('給与権限を保存しました');
    expect(actions.save).toHaveBeenCalledWith(org, member, 'none', 'manage');
    expect((screen.getByLabelText('給与権限の種類') as HTMLSelectElement).value).toBe('manage');
    actions.save.mockResolvedValue({ ok: true, data: 'none' });
    actions.list.mockResolvedValue(rows('none'));
    fireEvent.change(screen.getByLabelText('給与権限の種類'), { target: { value: 'none' } });
    fireEvent.click(screen.getByRole('button', { name: '給与権限を保存' }));
    await waitFor(() => expect(actions.save).toHaveBeenCalledTimes(2));
    await screen.findByText('給与権限を保存しました');
    expect(actions.save).toHaveBeenLastCalledWith(org, member, 'manage', 'none');
  });
  it('re-reads a concurrent change rather than retrying the write', async () => {
    await open('none');
    actions.save.mockResolvedValue({ ok: false, error: { code: 'VERSION_CONFLICT', message: '最新の設定を確認してください' } });
    actions.list.mockResolvedValue(rows('read'));
    fireEvent.change(screen.getByLabelText('給与権限の種類'), { target: { value: 'manage' } });
    fireEvent.click(screen.getByRole('button', { name: '給与権限を保存' }));
    await screen.findByText('最新の設定を確認してください');
    expect((screen.getByLabelText('給与権限の種類') as HTMLSelectElement).value).toBe('read');
    expect(actions.save).toHaveBeenCalledTimes(1);
  });
  it('blocks editing after unverified readback', async () => {
    await open('read');
    actions.save.mockResolvedValue({ ok: true, data: 'none' });
    actions.list.mockRejectedValue(new Error('offline'));
    fireEvent.change(screen.getByLabelText('給与権限の種類'), { target: { value: 'none' } });
    fireEvent.click(screen.getByRole('button', { name: '給与権限を保存' }));
    await screen.findByText('現在の給与権限を確認できません。再読み込みしてから確認してください');
    expect(screen.queryByRole('button', { name: '給与権限を保存' })).toBeNull();
  });
});
