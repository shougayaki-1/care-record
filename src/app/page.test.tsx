// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getSession: vi.fn(), logout: vi.fn(), replace: vi.fn(),
    params: new URLSearchParams(),
}));
const router = { replace: mocks.replace };
vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => mocks.params }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: mocks.getSession } } }));
vi.mock('@/utils/clientLogout', () => ({ logoutCurrentUser: mocks.logout }));
vi.mock('@/components/auth/AuthForm', () => ({ AuthForm: () => <div>ログインフォーム</div> }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: ({ label }: { label: string }) => <button>{label}</button> }));

import LoginPage from './page';

beforeEach(() => {
    vi.resetAllMocks();
    mocks.params = new URLSearchParams();
    mocks.logout.mockResolvedValue(undefined);
});
afterEach(cleanup);

it('keeps the existing logout-before-login on idle timeout and explains the next action', async () => {
    mocks.params = new URLSearchParams('reason=idle_timeout');
    render(<LoginPage />);
    expect(await screen.findByText('ログインフォーム')).toBeTruthy();
    expect(screen.getByText(/もう一度ログインしてください/)).toBeTruthy();
    expect(mocks.logout).toHaveBeenCalledOnce();
    expect(mocks.getSession).not.toHaveBeenCalled();
});

it('allows a failed session read to retry without rendering an incorrect login state', async () => {
    mocks.getSession.mockRejectedValueOnce(new Error('synthetic internal failure'))
        .mockResolvedValueOnce({ data: { session: null }, error: null });
    render(<LoginPage />);
    expect(await screen.findByText(/ログイン状態を取得できませんでした/)).toBeTruthy();
    expect(screen.queryByText('synthetic internal failure')).toBeNull();
    expect(screen.queryByText('ログインフォーム')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'もう一度確認' }));
    expect(await screen.findByText('ログインフォーム')).toBeTruthy();
    expect(mocks.getSession).toHaveBeenCalledTimes(2);
});

it('retains the in-app destination when an authenticated session already exists', async () => {
    mocks.params = new URLSearchParams({ next: '/app/profile' });
    mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'synthetic' } } }, error: null });
    render(<LoginPage />);
    await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/app/profile'));
    expect(screen.queryByText('ログインフォーム')).toBeNull();
});
