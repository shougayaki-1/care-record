// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock('@/app/actions/mcpControl', () => ({ getMcpImportControl: mocks.get, setMcpImportControl: mocks.set }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
import { McpImportSettings } from './McpImportSettings';
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockReset();
  mocks.get.mockResolvedValue({ ok: true, data: { enabled: false, conditions: null, confirmed_at: null } });
  mocks.set.mockResolvedValue({ ok: true, data: { enabled: true } });
  mocks.confirm.mockResolvedValue(true);
});
describe('MCP settings confirmation', () => {
  it('requires all conditions and a confirmation before enabling', async () => {
    render(<McpImportSettings organizationId="org" />);
    fireEvent.click(await screen.findByRole('button', { name: '確認して有効化' }));
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    for (const label of ['AI提供先', 'データ処理条件', '保存地域', '保存期間・ログ保持', '二次利用', '利用者への説明']) {
      fireEvent.change(screen.getByLabelText(`${label}の確認結果・根拠`), { target: { value: '確認済み' } });
    }
    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: '確認して有効化' }));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '確認して有効化' }));
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith('org', true, expect.objectContaining({ region: '確認済み' }), true));
    expect(await screen.findByText(/事業所の設定: 有効/)).toBeTruthy();
    expect(mocks.toast).toHaveBeenCalledWith('AI記録送信を有効にしました', 'success');
  });
  it('does not offer a control when the status cannot be read', async () => {
    mocks.get.mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: '拒否' } });
    render(<McpImportSettings organizationId="org" />);
    expect(await screen.findByText(/設定を取得できませんでした/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '確認して有効化' })).toBeNull();
  });
  it.each(['returned failure', 'rejected read'] as const)('retries the same organization once after a %s', async (failure) => {
    if (failure === 'returned failure') {
      mocks.get.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '拒否' } });
    } else {
      mocks.get.mockRejectedValueOnce(new Error('synthetic network error'));
    }
    let settleRetry!: (value: unknown) => void;
    mocks.get.mockImplementationOnce(() => new Promise(resolve => { settleRetry = resolve; }));
    render(<McpImportSettings organizationId="org" />);

    const retry = await screen.findByRole('button', { name: 'AI記録送信の設定取得を再試行' });
    expect(screen.getByRole('alert').textContent).toContain('設定を取得できませんでした。');
    expect(screen.queryByRole('button', { name: '確認して有効化' })).toBeNull();
    fireEvent.click(retry);
    expect(screen.getByRole('progressbar', { name: 'AI記録送信の設定を読み込み中' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'AI記録送信の設定取得を再試行' })).toBeNull();
    expect(screen.queryByRole('button', { name: '確認して有効化' })).toBeNull();
    expect(mocks.get.mock.calls).toEqual([['org'], ['org']]);

    await act(async () => settleRetry({ ok: true, data: { enabled: false, conditions: null, confirmed_at: null } }));
    expect(await screen.findByText(/事業所の設定: 停止中/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '確認して有効化' })).toBeTruthy();
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('ignores a delayed retry after switching organizations', async () => {
    mocks.get.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '拒否' } });
    let settleOld!: (value: unknown) => void;
    mocks.get.mockImplementationOnce(() => new Promise(resolve => { settleOld = resolve; }));
    const view = render(<McpImportSettings organizationId="first" />);
    fireEvent.click(await screen.findByRole('button', { name: 'AI記録送信の設定取得を再試行' }));
    view.rerender(<McpImportSettings organizationId="second" />);
    expect(await screen.findByText(/事業所の設定: 停止中/)).toBeTruthy();

    await act(async () => settleOld({ ok: true, data: { enabled: true, conditions: { provider: 'older workspace', processing: '', region: '', retention: '', secondary_use: '', notice: '' }, confirmed_at: null } }));
    expect(mocks.get.mock.calls).toEqual([['first'], ['first'], ['second']]);
    expect(screen.getByRole('button', { name: '確認して有効化' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'AI記録送信を停止' })).toBeNull();
    expect(screen.queryByDisplayValue('older workspace')).toBeNull();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('clears the previous organization while the next status is loading', async () => {
    mocks.get.mockResolvedValueOnce({ ok: true, data: { enabled: true, conditions: { provider: 'previous', processing: 'a', region: 'b', retention: 'c', secondary_use: 'd', notice: 'e' }, confirmed_at: null } });
    let resolveNext!: (value: unknown) => void;
    mocks.get.mockImplementationOnce(() => new Promise(resolve => { resolveNext = resolve; }));
    const view = render(<McpImportSettings organizationId="first" />);
    expect(await screen.findByDisplayValue('previous')).toBeTruthy();
    view.rerender(<McpImportSettings organizationId="second" />);
    expect(screen.queryByDisplayValue('previous')).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI記録送信を停止' })).toBeNull();
    resolveNext({ ok: true, data: { enabled: false, conditions: null, confirmed_at: null } });
    expect(await screen.findByRole('button', { name: '確認して有効化' })).toBeTruthy();
    expect(screen.getByLabelText('AI提供先の確認結果・根拠')).toHaveProperty('value', '');
  });

  it.each(['workspace switch', 'leave settings'] as const)('does not send a late stop confirmation after %s', async (navigation) => {
    mocks.get.mockResolvedValue({ ok: true, data: { enabled: true, conditions: null, confirmed_at: null } });
    let respond!: (value: boolean) => void;
    mocks.confirm.mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
    const view = render(<McpImportSettings organizationId="first" />);
    fireEvent.click(await screen.findByRole('button', { name: 'AI記録送信を停止' }));
    expect(mocks.confirm).toHaveBeenCalledOnce();

    if (navigation === 'workspace switch') {
      view.rerender(<McpImportSettings organizationId="second" />);
      expect(await screen.findByRole('button', { name: 'AI記録送信を停止' })).toBeTruthy();
      expect(mocks.get).toHaveBeenLastCalledWith('second');
    } else view.unmount();

    await act(async () => respond(true));
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'success', result: { ok: true, data: { enabled: false } } },
    { name: 'failure', result: { ok: false, error: { code: 'FORBIDDEN', message: '設定を変更できません' } } },
  ])('does not show a previous workspace save $name in the new workspace', async ({ result }) => {
    mocks.get.mockResolvedValue({ ok: true, data: { enabled: true, conditions: null, confirmed_at: null } });
    let settle!: (value: typeof result) => void;
    mocks.set.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
    const view = render(<McpImportSettings organizationId="first" />);
    fireEvent.click(await screen.findByRole('button', { name: 'AI記録送信を停止' }));
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith('first', false, expect.any(Object), true));

    view.rerender(<McpImportSettings organizationId="second" />);
    expect(await screen.findByRole('button', { name: 'AI記録送信を停止' })).toHaveProperty('disabled', false);
    expect(mocks.get).toHaveBeenLastCalledWith('second');
    await act(async () => settle(result));

    expect(mocks.set).toHaveBeenCalledTimes(1);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(screen.getByText(/事業所の設定: 有効/)).toBeTruthy();
  });

  it('shows a failure and unlocks editing when still in the saving workspace', async () => {
    mocks.get.mockResolvedValue({ ok: true, data: { enabled: true, conditions: null, confirmed_at: null } });
    mocks.set.mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: '設定を変更できません' } });
    render(<McpImportSettings organizationId="org" />);
    const stop = await screen.findByRole('button', { name: 'AI記録送信を停止' });
    fireEvent.click(stop);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('設定を変更できません', 'error'));
    expect(stop).toHaveProperty('disabled', false);
    expect(screen.getByText(/事業所の設定: 有効/)).toBeTruthy();
  });
});
