// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    push: vi.fn(), replace: vi.fn(), preview: vi.fn(), session: vi.fn(),
}));
const router = { push: mocks.push, replace: mocks.replace };
const params = new URLSearchParams('code=synthetic-invitation');
vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => params }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: mocks.session } } }));
vi.mock('@/app/actions/accounts', () => ({ getInvitationPreview: mocks.preview }));

import JoinPage from './page';

beforeEach(() => {
    vi.resetAllMocks();
    mocks.session.mockResolvedValue({ data: { session: null } });
});
afterEach(cleanup);

it('keeps invitation details, expiry and the login destination under a semantic title', async () => {
    mocks.preview.mockResolvedValue({ ok: true, data: {
        valid: true, orgName: '合成事業所', targetName: '合成職員', roleNames: ['職員'], expiresAt: '2027-01-08T00:00:00Z',
    } });
    render(<JoinPage />);
    expect(await screen.findByRole('heading', { level: 1, name: '招待が届いています' })).toBeTruthy();
    expect(screen.getByText('合成事業所')).toBeTruthy();
    expect(screen.getByText('合成職員')).toBeTruthy();
    expect(screen.getByText(/有効期限:/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ログインして参加' }));
    expect(mocks.push).toHaveBeenCalledWith('/?next=' + encodeURIComponent('/setup?inviteCode=synthetic-invitation'));
});

it('keeps the invalid invitation message distinct from the valid invitation title', async () => {
    mocks.preview.mockResolvedValue({ ok: true, data: { valid: false } });
    render(<JoinPage />);
    expect(await screen.findByRole('heading', { level: 1, name: '招待リンクが無効です' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ログインして参加' })).toBeNull();
});
