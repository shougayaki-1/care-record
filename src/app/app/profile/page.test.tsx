// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '@/components/ui/ConfirmProvider';
import ProfilePage from './page';

const mock = vi.hoisted(() => ({ verify: vi.fn(), request: vi.fn(), logout: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: null } }) } } }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ loading: false }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({}) }));
vi.mock('@/components/profile/BusinessAlertSettings', () => ({ BusinessAlertSettings: () => null }));
vi.mock('@/hooks/useReauth', () => ({ useReauth: () => ({ requestReauth: mock.verify }) }));
vi.mock('@/app/actions/user', () => ({ deleteUserAccount: mock.request }));
vi.mock('@/app/actions/authSecurity', () => ({}));
vi.mock('@/utils/clientLogout', () => ({ logoutCurrentUser: mock.logout }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('presents account settings as a single page with semantic section headings and preserves the AI connection link', async () => {
    render(<ConfirmProvider><ProfilePage /></ConfirmProvider>);
    await screen.findByRole('heading', { level: 2, name: '外部サービスへのアクセス許可' });
    for (const name of ['基本情報', 'ログインとセキュリティ', 'ログイン方法', 'アカウントの退会']) {
        expect(screen.getByRole('heading', { level: 2, name })).toBeTruthy();
    }
    expect(screen.getByRole('heading', { level: 3, name: 'メールアドレス変更' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '接続済みAIアプリ' }).getAttribute('href')).toBe('/app/ai-connections');
    const save = screen.getByRole('button', { name: '基本情報・パスワードを保存' });
    const links = screen.getByRole('heading', { name: '外部サービスへのアクセス許可' });
    expect(save.compareDocumentPosition(links) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it.each(['取消', '中断', '失敗', '成功'])('退会申請の説明と終了条件 %s', async outcome => {
    mock.verify.mockResolvedValue(outcome === '中断' ? null : { token: 'example' });
    mock.request.mockResolvedValue(outcome === '成功' ? { ok: true, data: { success: true } }
        : { ok: false, error: { code: 'VALIDATION_ERROR', message: '申請できません' } });
    mock.logout.mockImplementation(() => new Promise(() => {}));
    render(<ConfirmProvider><ProfilePage /></ConfirmProvider>);
    const start = await screen.findByRole('button', { name: '退会する' });
    const notice = screen.getByText(/利用停止.*提供記録.*事業所.*個人情報/);
    fireEvent.click(start);
    const dialog = within(await screen.findByRole('dialog', { name: 'アカウントの退会' }));
    expect(dialog.getByText(notice.textContent!)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: outcome === '取消' ? 'キャンセル' : '退会する' }));
    await screen.findByRole('button', { name: '退会する' });
    if (outcome === '失敗') await screen.findByText('申請できません');
    expect(mock.verify).toHaveBeenCalledTimes(outcome === '取消' ? 0 : 1);
    expect(mock.request).toHaveBeenCalledTimes(['失敗', '成功'].includes(outcome) ? 1 : 0);
    expect(mock.logout).toHaveBeenCalledTimes(outcome === '成功' ? 1 : 0);
});
