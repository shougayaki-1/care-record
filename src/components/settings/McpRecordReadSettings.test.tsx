// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock('@/app/actions/mcpRecordReadControl', () => ({ getMcpRecordReadControl: mocks.get, setMcpRecordReadControl: mocks.set }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
import { McpRecordReadSettings } from './McpRecordReadSettings';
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
    render(<McpRecordReadSettings organizationId="org" />);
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
  });
  it('does not offer a control when the status cannot be read', async () => {
    mocks.get.mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: '拒否' } });
    render(<McpRecordReadSettings organizationId="org" />);
    expect(await screen.findByText(/設定を取得できませんでした/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '確認して有効化' })).toBeNull();
  });
  it.each(['returned failure', 'rejected read'] as const)('retries only the current record-read settings after a %s', async (failure) => {
    if (failure === 'returned failure') {
      mocks.get.mockResolvedValueOnce({ ok: false, error: { code: 'INTERNAL', message: '合成エラーの内部情報' } });
    } else {
      mocks.get.mockRejectedValueOnce(new Error('合成エラーの内部情報'));
    }
    let resolveRetry!: (value: unknown) => void;
    mocks.get.mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve; }));
    render(<McpRecordReadSettings organizationId="same-office" />);
    expect(await screen.findByText(/設定を取得できませんでした/)).toBeTruthy();
    expect(screen.queryByText('合成エラーの内部情報')).toBeNull();
    expect(screen.queryByRole('button', { name: '確認して有効化' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI記録参照を停止' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'AI記録参照の設定取得を再試行' }));
    expect(screen.getByRole('progressbar', { name: 'AI記録参照の設定を読み込み中' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'AI記録参照の設定取得を再試行' })).toBeNull();
    expect(screen.queryByRole('button', { name: '確認して有効化' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI記録参照を停止' })).toBeNull();
    await act(async () => resolveRetry({ ok: true, data: { enabled: true, conditions: null, confirmed_at: null } }));
    expect(await screen.findByRole('button', { name: 'AI記録参照を停止' })).toBeTruthy();
    expect(screen.queryByText(/設定を取得できませんでした/)).toBeNull();
    expect(mocks.get.mock.calls).toEqual([['same-office'], ['same-office']]);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('keeps setup and stop hidden when the same-organization retry fails too', async () => {
    mocks.get.mockRejectedValueOnce(new Error('合成の初回失敗'));
    mocks.get.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '合成の再試行失敗' } });
    render(<McpRecordReadSettings organizationId="same-office" />);
    fireEvent.click(await screen.findByRole('button', { name: 'AI記録参照の設定取得を再試行' }));
    expect(await screen.findByRole('button', { name: 'AI記録参照の設定取得を再試行' })).toBeTruthy();
    expect(screen.queryByText('合成の再試行失敗')).toBeNull();
    expect(screen.queryByRole('button', { name: '確認して有効化' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI記録参照を停止' })).toBeNull();
    expect(mocks.get.mock.calls).toEqual([['same-office'], ['same-office']]);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('never shows a late result from an old organization read retry', async () => {
    mocks.get.mockRejectedValueOnce(new Error('合成の取得エラー'));
    let resolveOld!: (value: unknown) => void;
    mocks.get.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    const view = render(<McpRecordReadSettings organizationId="office-old" />);
    fireEvent.click(await screen.findByRole('button', { name: 'AI記録参照の設定取得を再試行' }));
    view.rerender(<McpRecordReadSettings organizationId="office-new" />);
    expect(await screen.findByRole('button', { name: '確認して有効化' })).toBeTruthy();
    await act(async () => resolveOld({ ok: true, data: { enabled: true, conditions: {
      provider: '合成の旧事業所', processing: '', region: '', retention: '', secondary_use: '', notice: '',
    }, confirmed_at: null } }));
    expect(screen.getByRole('button', { name: '確認して有効化' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'AI記録参照を停止' })).toBeNull();
    expect(screen.queryByDisplayValue('合成の旧事業所')).toBeNull();
    expect(mocks.get.mock.calls).toEqual([['office-old'], ['office-old'], ['office-new']]);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('clears the previous organization while the next status is loading', async () => {
    mocks.get.mockResolvedValueOnce({ ok: true, data: { enabled: true, conditions: { provider: 'previous', processing: 'a', region: 'b', retention: 'c', secondary_use: 'd', notice: 'e' }, confirmed_at: null } });
    let resolveNext!: (value: unknown) => void;
    mocks.get.mockImplementationOnce(() => new Promise(resolve => { resolveNext = resolve; }));
    const view = render(<McpRecordReadSettings organizationId="first" />);
    expect(await screen.findByDisplayValue('previous')).toBeTruthy();
    view.rerender(<McpRecordReadSettings organizationId="second" />);
    expect(screen.queryByDisplayValue('previous')).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI記録参照を停止' })).toBeNull();
    resolveNext({ ok: true, data: { enabled: false, conditions: null, confirmed_at: null } });
    expect(await screen.findByRole('button', { name: '確認して有効化' })).toBeTruthy();
    expect(screen.getByLabelText('AI提供先の確認結果・根拠')).toHaveProperty('value', '');
  });

});
