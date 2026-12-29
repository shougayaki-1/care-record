// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import SuperAdminDashboard from './page';

const load = vi.hoisted(() => vi.fn());
vi.mock('@/app/actions/super-admin', () => ({ getAllOrganizations: load }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => null }));
beforeEach(() => { load.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([0, 1, 2])('keeps a named table and one refresh action for %i organizations', async count => {
  const data = Array.from({ length: count }, (_, index) => ({
    id: String(index), name: '合成事業所'.repeat(12) + index, createdAt: '2026-10-01', staffCount: 2, clientCount: 1,
  }));
  load.mockResolvedValue({ ok: true, data });
  render(<SuperAdminDashboard />);
  expect(screen.getByRole('heading', { level: 1, name: '事業所管理' })).toBeTruthy();
  await screen.findByRole('region', { name: '事業所一覧' });
  if (!count) expect(screen.getByText('登録されている事業所はありません')).toBeTruthy();
  for (const org of data) expect(screen.getByText(org.name)).toBeTruthy();
  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '更新' }));
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
});

it('distinguishes failure from an empty office list', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  load.mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '取得できませんでした' } });
  render(<SuperAdminDashboard />);
  await screen.findByRole('alert');
  expect(screen.queryByRole('table')).toBeNull();
});
