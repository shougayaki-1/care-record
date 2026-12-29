// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SuperAdminDashboard from './page';

const load = vi.hoisted(() => vi.fn());
vi.mock('@/app/actions/super-admin', () => ({ getAllOrganizations: load }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => null }));
afterEach(cleanup);

it('labels last-selected profiles as records, independently of staff roster size', async () => {
  load.mockResolvedValueOnce({ ok: true, data: [2, 0, null].map((staffCount, index) => ({
    id: String(index), name: ['名簿3名', '合成事業所B', '合成事業所C'][index],
    createdAt: '2026-10-01', staffCount, clientCount: 1,
  })) });
  render(<SuperAdminDashboard />);
  await screen.findByRole('columnheader', { name: '最終選択先のプロフィール数' });
  for (const [index, count] of ['2 件', '0 件', '不明'].entries()) {
    expect(within(screen.getAllByRole('row')[index + 1]).getByText(count)).toBeTruthy();
  }
  expect(screen.queryByText('スタッフ数')).toBeNull();
});
