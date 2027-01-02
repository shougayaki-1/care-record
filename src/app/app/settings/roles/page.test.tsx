// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_PERMISSIONS } from '@/utils/permissions';
import RolesPage from './page';

const state = vi.hoisted(() => ({
  roles: true, accounts: false, org: 'office', selected: '', read: vi.fn(), overview: vi.fn(), from: vi.fn(),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/app/settings/roles', useSearchParams: () => new URLSearchParams({ role: state.selected }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: {
  id: state.org, role: 'member', effectivePermissions: {
    ...EMPTY_PERMISSIONS, management: { ...EMPTY_PERMISSIONS.management, roles: state.roles, accounts: state.accounts },
  },
} }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/app/actions/roles', () => ({ getOrgRolesFull: state.read }));
vi.mock('@/app/actions/accounts', () => ({ getAccountOverview: state.overview }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: state.from } }));

beforeEach(() => {
  vi.resetAllMocks();
  state.roles = true;
  state.accounts = false;
  state.selected = '';
  state.org = 'office';
  state.read.mockResolvedValue({ ok: true, data: [
    { id: 'role', name: '記録担当', permissions: { ...EMPTY_PERMISSIONS, records: { ...EMPTY_PERMISSIONS.records, view: 'assigned' } } },
    { id: 'privileged', name: '管理担当', permissions: { ...EMPTY_PERMISSIONS, management: { ...EMPTY_PERMISSIONS.management, roles: true } } },
  ] });
});
afterEach(cleanup);

it('allows role-only access to definitions and blocks privileged edits and all account reads', async () => {
  render(<RolesPage />);
  fireEvent.click(await screen.findByRole('button', { name: '記録担当' }));
  expect(screen.getByText(/閲覧 担当/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'ロールを編集' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '一覧へ戻る' }));
  fireEvent.click(screen.getByRole('button', { name: '管理担当' }));
  expect(screen.queryByRole('button', { name: 'ロールを編集' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '付与先' })).toBeNull();
  expect(state.overview).not.toHaveBeenCalled();
  expect(state.from).not.toHaveBeenCalled();
});

it('rejects an accounts-only deep link before reading role definitions', () => {
  state.accounts = true;
  state.roles = false;
  state.selected = 'role';
  render(<RolesPage />);
  expect(screen.getByRole('alert').textContent).toContain('ロール管理権限');
  expect(state.read).not.toHaveBeenCalled();
  expect(state.from).not.toHaveBeenCalled();
});

it('reads assignments on selection only, using organization, role and user IDs, never invitations', async () => {
  state.accounts = true;
  const role = vi.fn().mockResolvedValue({ data: [{ user_id: 'member', organization_members: { id: 'office-membership' } }] });
  const org = vi.fn(() => ({ eq: role }));
  state.from.mockReturnValueOnce({ select: () => ({ eq: org }) })
    .mockReturnValueOnce({ select: () => ({ in: () => ({ data: [{ id: 'member', name: '合成職員' }] }) }) });
  const view = render(<RolesPage />);
  const item = await screen.findByRole('button', { name: '記録担当' });
  expect(state.from).not.toHaveBeenCalled();
  fireEvent.click(item);
  expect(state.from).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: '付与先' }));
  expect((await screen.findByRole('link', { name: '合成職員の権限を管理' })).getAttribute('href')).toBe('/app/accounts?member=office-membership&pane=permissions');
  expect(org).toHaveBeenCalledWith('organization_id', 'office');
  expect(role).toHaveBeenCalledWith('role_id', 'role');
  expect(state.overview).not.toHaveBeenCalled();
  state.org = 'other-office';
  state.selected = 'role';
  state.read.mockResolvedValue({ ok: true, data: [{ id: 'another', name: '別事業所', permissions: EMPTY_PERMISSIONS }] });
  view.rerender(<RolesPage />);
  expect(screen.queryByText('合成職員')).toBeNull();
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('指定したロール'));
  expect(state.from).toHaveBeenCalledTimes(2);
});
