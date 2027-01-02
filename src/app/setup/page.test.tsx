// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import type { ButtonHTMLAttributes } from 'react';

const mocks = vi.hoisted(() => ({
  callback: null as ((event: AuthChangeEvent, session: Session | null) => void | Promise<void>) | null,
  name: '', inviteCode: null as string | null,
  profileError: null as { code: string } | null, membershipError: null as { code: string } | null,
  preview: vi.fn(), replace: vi.fn(), push: vi.fn(),
  query: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => ({ get: () => mocks.inviteCode }),
}));
vi.mock('@/lib/supabase', () => ({ supabase: {
  auth: { onAuthStateChange: (callback: typeof mocks.callback) => {
    mocks.callback = callback;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  } },
  from: (table: string) => {
    mocks.query(table);
    return { select: () => ({ eq: () => table === 'profiles'
    ? { single: async () => ({ data: mocks.profileError ? null : { name: mocks.name }, error: mocks.profileError }) }
    : Promise.resolve({ data: mocks.membershipError ? null : [], error: mocks.membershipError }),
    }) };
  },
} }));
vi.mock('@/app/actions/accounts', () => ({ acceptInvitation: vi.fn(), getInvitationPreview: mocks.preview }));
vi.mock('@/app/actions/user', () => ({ createOrganization: vi.fn(), updateOwnProfile: vi.fn() }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/components/ui', () => ({
  AppButton: ({ children, onClick, disabled, href }: ButtonHTMLAttributes<HTMLButtonElement> & { href?: string }) =>
    href ? <a href={href}>{children}</a> : <button onClick={onClick} disabled={disabled}>{children}</button>,
}));

const router = { replace: mocks.replace, push: mocks.push };

import SetupPage from './page';

beforeEach(() => {
  mocks.name = '';
  mocks.inviteCode = null;
  mocks.profileError = null;
  mocks.membershipError = null;
  mocks.preview.mockReset().mockResolvedValue({ ok: true, data: { valid: false } });
  mocks.query.mockClear();
});
afterEach(cleanup);

async function loadUser(name = '', { email }: { email?: string } = { email: 'user@example.com' }) {
  mocks.name = name;
  await act(async () => {
    mocks.callback!('INITIAL_SESSION', { user: { id: 'user-without-membership', email } } as Session);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

function expectRecoveryForm() {
  const form = screen.getByRole('button', { name: '別のアカウントでログインする' }).closest('form');
  expect(form?.getAttribute('action')).toBe('/api/auth/recover');
  expect(form?.getAttribute('method')).toBe('post');
}

describe('setup recovery is always accessible', () => {
  it('初期ロード中にログアウトできる', () => {
    render(<SetupPage />);
    expect(screen.getByText('セットアップ情報を取得中...')).toBeTruthy();
    expect(screen.queryByText(/現在ログイン中:/)).toBeNull();
    expectRecoveryForm();
  });

  it('セッション判明時に初期ロード中でもメールを表示する', () => {
    render(<SetupPage />);
    act(() => {
      mocks.callback!('INITIAL_SESSION', { user: { id: 'user-without-membership', email: 'user@example.com' } } as Session);
    });
    expect(screen.getByText('セットアップ情報を取得中...')).toBeTruthy();
    expect(screen.getByText('現在ログイン中: user@example.com')).toBeTruthy();
    expectRecoveryForm();
  });

  it('プロフィール入力中にログアウトできる', async () => {
    render(<SetupPage />);
    await loadUser();
    expect(screen.getByText('ようこそ！')).toBeTruthy();
    expect(screen.getByText('現在ログイン中: user@example.com')).toBeTruthy();
    expectRecoveryForm();
  });

  it('所属のない本人も事業所の新規作成や参加をせずに退職後の窓口へ進める', async () => {
    render(<SetupPage />);
    await loadUser('利用者');
    expect(screen.getByRole('link', { name: '退職後の給与明細を確認' }).getAttribute('href')).toBe('/attendance-v2/former');
  });

  it.each(['choice', 'create', 'join'])('%s ステップにログアウトを表示する', async step => {
    render(<SetupPage />);
    await loadUser('利用者');
    if (step === 'create') fireEvent.click(screen.getByText('新しい事業所を作成する'));
    if (step === 'join') fireEvent.click(screen.getByText('既存の事業所に参加する'));
    expect(screen.getByText('現在ログイン中: user@example.com')).toBeTruthy();
    expectRecoveryForm();
  });

  it('無効な招待コードでもログアウト導線を残す', async () => {
    mocks.inviteCode = 'expired-invite';
    render(<SetupPage />);
    await loadUser('利用者');
    expect(screen.getByText(/招待コードが無効または期限切れ/)).toBeTruthy();
    expect(screen.getByText('現在ログイン中: user@example.com')).toBeTruthy();
    expectRecoveryForm();
  });

  it.each([undefined, ''])('メールが %s のときメール行を表示しない', async email => {
    render(<SetupPage />);
    await loadUser('', { email });
    expect(screen.queryByText(/現在ログイン中:/)).toBeNull();
    expectRecoveryForm();
  });

  it('セッションからメールがなくなると以前の表示を消す', async () => {
    render(<SetupPage />);
    await loadUser();
    act(() => {
      mocks.callback!('USER_UPDATED', { user: { id: 'user-without-membership' } } as Session);
    });
    expect(screen.queryByText(/現在ログイン中:/)).toBeNull();
    expectRecoveryForm();
  });

  it('ログアウト通知でメールを消して既存の遷移を維持する', async () => {
    render(<SetupPage />);
    await loadUser();
    act(() => { mocks.callback!('SIGNED_OUT', null); });
    expect(screen.queryByText(/現在ログイン中:/)).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith('/');
  });
});


describe('setup auth notifications preserve wizard progress', () => {
  it('returns from the auth notification before starting Supabase queries', async () => {
    render(<SetupPage />);
    await act(async () => {
      const result = mocks.callback!('INITIAL_SESSION', { user: { id: 'setup-user' } } as Session);
      expect(result).toBeUndefined();
      expect(mocks.query).not.toHaveBeenCalled();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(mocks.query.mock.calls).toEqual([['profiles'], ['organization_members']]);
    expect(screen.getByText('ようこそ！')).toBeTruthy();
  });

  it.each(['INITIAL_SESSION', 'SIGNED_IN', 'TOKEN_REFRESHED', 'USER_UPDATED'] as const)('does not reset the create step on %s', async event => {
    render(<SetupPage />);
    await loadUser('利用者');
    fireEvent.click(screen.getByText('新しい事業所を作成する'));
    fireEvent.change(screen.getByLabelText('事業所名'), { target: { value: '入力中の事業所' } });
    await act(async () => {
      mocks.callback!(event, { user: { id: 'user-without-membership', email: 'updated@example.com' } } as Session);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.getByRole('button', { name: '作成して開始' })).toBeTruthy();
    expect((screen.getByLabelText('事業所名') as HTMLInputElement).value).toBe('入力中の事業所');
    expect(screen.getByText('現在ログイン中: updated@example.com')).toBeTruthy();
  });
});

describe('setup distinguishes missing information from failed reads', () => {
  it.each(['profile', 'membership'] as const)('recovers explicitly when %s cannot be read', async resource => {
    if (resource === 'profile') mocks.profileError = { code: 'network' };
    else mocks.membershipError = { code: 'network' };
    render(<SetupPage />);
    await loadUser('合成職員');
    expect(screen.getByText(/セットアップ情報を取得できませんでした/)).toBeTruthy();
    expect(screen.queryByText('ようこそ！')).toBeNull();
    expect(screen.queryByText('事業所の設定')).toBeNull();
    expectRecoveryForm();
    mocks.profileError = null;
    mocks.membershipError = null;
    fireEvent.click(screen.getByRole('button', { name: 'もう一度読み込む' }));
    await loadUser('合成職員');
    expect(await screen.findByText('事業所の設定')).toBeTruthy();
  });

  it('still distinguishes an absent first-use profile from a failed read', async () => {
    mocks.profileError = { code: 'PGRST116' };
    render(<SetupPage />);
    await loadUser();
    expect(screen.getByText('ようこそ！')).toBeTruthy();
    expect(screen.queryByText(/セットアップ情報を取得できませんでした/)).toBeNull();
  });

  it('uses one invited preview to choose the initial step and show the organization', async () => {
    mocks.inviteCode = 'synthetic-invite';
    mocks.preview.mockResolvedValue({ ok: true, data: { valid: true, targetName: '合成職員', orgName: '合成事業所' } });
    render(<SetupPage />);
    await loadUser();
    expect(screen.getByText('合成事業所')).toBeTruthy();
    expect(screen.getByText('合成職員')).toBeTruthy();
    expect(mocks.preview).toHaveBeenCalledExactlyOnceWith('synthetic-invite');
  });

  it('does not guess the invited name when the preview fails; a retry restores it', async () => {
    mocks.inviteCode = 'synthetic-invite';
    mocks.preview.mockRejectedValueOnce(new Error('synthetic preview failure'));
    render(<SetupPage />);
    await loadUser();
    expect(screen.getByText(/セットアップ情報を取得できませんでした/)).toBeTruthy();
    expect(screen.queryByText('ようこそ！')).toBeNull();
    expect(screen.queryByRole('button', { name: '参加する' })).toBeNull();
    mocks.preview.mockResolvedValue({ ok: true, data: { valid: true, targetName: '合成職員', orgName: '合成事業所' } });
    fireEvent.click(screen.getByRole('button', { name: 'もう一度読み込む' }));
    await loadUser();
    expect(screen.getByText('合成事業所')).toBeTruthy();
    expect(mocks.preview).toHaveBeenCalledTimes(2);
  });
});
