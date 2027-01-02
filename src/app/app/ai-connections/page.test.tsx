// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ listGrants: vi.fn(), revokeGrant: vi.fn(), confirm: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { oauth: {
  listGrants: mocks.listGrants,
  revokeGrant: mocks.revokeGrant,
} } } }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));

import AiConnectionsPage from './page';

const grant = {
  client: { id: 'synthetic-client', name: 'テストAIアプリ', uri: 'https://client.invalid' },
  scopes: [],
  granted_at: '2026-12-21T00:00:00Z',
};
const emptyMessage = '接続中のAIアプリはありません。';

beforeEach(() => { vi.resetAllMocks(); });
afterEach(cleanup);

it('keeps a failed read distinct from an empty list and loads it on one explicit retry', async () => {
  const success = { error: null, data: [grant] };
  let finish!: (result: typeof success) => void;
  mocks.listGrants.mockResolvedValueOnce({ error: { message: 'synthetic read failure' }, data: [] })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));

  render(<AiConnectionsPage />);
  expect(screen.getByRole('heading', { level: 1, name: 'AIアプリとの接続' })).toBeTruthy();
  expect(await screen.findByText('接続一覧を取得できませんでした')).toBeTruthy();
  expect(screen.queryByText(emptyMessage)).toBeNull();
  expect(screen.queryByText('synthetic read failure')).toBeNull();
  expect(mocks.listGrants).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: '再試行' }));
  expect(screen.getByRole('progressbar')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '再試行' })).toBeNull();
  expect(mocks.listGrants).toHaveBeenCalledTimes(2);
  await act(async () => finish(success));

  expect(await screen.findByText('テストAIアプリ')).toBeTruthy();
  expect(screen.queryByText('接続一覧を取得できませんでした')).toBeNull();
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.revokeGrant).not.toHaveBeenCalled();
});

it('lets a rejected read recover and shows the empty message only after a successful empty result', async () => {
  mocks.listGrants.mockRejectedValueOnce(new Error('synthetic rejected read'))
    .mockResolvedValueOnce({ error: null, data: [] });
  render(<AiConnectionsPage />);
  expect(await screen.findByText('接続一覧を取得できませんでした')).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText(emptyMessage)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '再試行' }));
  expect(await screen.findByText(emptyMessage)).toBeTruthy();
  expect(mocks.listGrants).toHaveBeenCalledTimes(2);
  expect(mocks.revokeGrant).not.toHaveBeenCalled();
});

it('shows how to reconnect a removed AI app without reconnecting it automatically', async () => {
  mocks.listGrants
    .mockResolvedValueOnce({ error: null, data: [grant] })
    .mockResolvedValueOnce({ error: null, data: [] });
  mocks.confirm.mockResolvedValueOnce(true);
  mocks.revokeGrant.mockResolvedValueOnce({ error: null });

  render(<AiConnectionsPage />);
  expect(await screen.findByText('テストAIアプリ')).toBeTruthy();
  expect(mocks.revokeGrant).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '接続を解除' }));

  expect(await screen.findByText('接続中のAIアプリはありません。')).toBeTruthy();
  const guidance = screen.getByText(/解除は選んだAIアプリの接続が対象です/);
  expect(guidance.textContent).toContain('もう一度使うには、AIアプリ側からCareRecordへの接続を開始してください');
  expect(guidance.textContent).toContain('CareRecordで本人確認を行い、接続を許可してください');
  expect(guidance.textContent).toContain('発行済みアクセストークンの有効・無効は、この画面では確認できません');
  expect(mocks.confirm).toHaveBeenCalledWith({ message: 'テストAIアプリ との接続を解除しますか？' });
  expect(mocks.revokeGrant).toHaveBeenCalledExactlyOnceWith({ clientId: 'synthetic-client' });
  expect(mocks.listGrants).toHaveBeenCalledTimes(2);
});

it.each(['error response', 'rejection'])(
  'hides the stale grant after a failed post-revocation read (%s) and retries only the read',
  async (failure) => {
    mocks.listGrants.mockResolvedValueOnce({ error: null, data: [grant] });
    if (failure === 'rejection') {
      mocks.listGrants.mockRejectedValueOnce(new Error('private post-revocation read failure'));
    } else {
      mocks.listGrants.mockResolvedValueOnce({
        error: { message: 'private post-revocation read failure' }, data: [grant],
      });
    }
    mocks.listGrants.mockResolvedValueOnce({ error: null, data: [] });
    mocks.confirm.mockResolvedValueOnce(true);
    mocks.revokeGrant.mockResolvedValueOnce({ error: null });

    render(<AiConnectionsPage />);
    await screen.findByText(grant.client.name);
    fireEvent.click(screen.getByRole('button', { name: '接続を解除' }));

    expect(await screen.findByText('接続一覧を取得できませんでした')).toBeTruthy();
    expect(screen.queryByText(grant.client.name)).toBeNull();
    expect(screen.queryByText(emptyMessage)).toBeNull();
    expect(screen.queryByText(/private post-revocation/)).toBeNull();
    expect(screen.queryByRole('button', { name: '接続を解除' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    expect(await screen.findByText(emptyMessage)).toBeTruthy();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.revokeGrant).toHaveBeenCalledExactlyOnceWith({ clientId: grant.client.id });
    expect(mocks.listGrants).toHaveBeenCalledTimes(3);
  },
);

it.each(['error response', 'rejection'])(
  'does not assume a revocation result (%s) and retries only the read on request',
  async (failure) => {
    mocks.listGrants.mockResolvedValueOnce({ error: null, data: [grant] })
      .mockResolvedValueOnce({ error: null, data: [grant] });
    mocks.confirm.mockResolvedValueOnce(true);
    if (failure === 'rejection') {
      mocks.revokeGrant.mockRejectedValueOnce(new Error('private revoke failure'));
    } else {
      mocks.revokeGrant.mockResolvedValueOnce({ error: { message: 'private revoke failure' } });
    }

    render(<AiConnectionsPage />);
    await screen.findByText(grant.client.name);
    fireEvent.click(screen.getByRole('button', { name: '接続を解除' }));

    expect(await screen.findByText('解除結果を確認できませんでした。接続一覧を再取得して状態を確認してください。')).toBeTruthy();
    expect(screen.queryByText(grant.client.name)).toBeNull();
    expect(screen.queryByText(emptyMessage)).toBeNull();
    expect(screen.queryByText(/private revoke failure/)).toBeNull();
    expect(screen.queryByRole('button', { name: '接続を解除' })).toBeNull();
    expect(mocks.listGrants).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '接続一覧を再取得' }));
    expect(await screen.findByText(grant.client.name)).toBeTruthy();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.revokeGrant).toHaveBeenCalledExactlyOnceWith({ clientId: grant.client.id });
    expect(mocks.listGrants).toHaveBeenCalledTimes(2);
  },
);

it('does not start another revocation while the first is pending', async () => {
  const secondGrant = { ...grant, client: { ...grant.client, id: 'other-client', name: '別のAIアプリ' } };
  mocks.listGrants.mockResolvedValueOnce({ error: null, data: [grant, secondGrant] })
    .mockResolvedValueOnce({ error: null, data: [secondGrant] });
  mocks.confirm.mockResolvedValueOnce(true);
  let finish!: (result: { error: null }) => void;
  mocks.revokeGrant.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));

  render(<AiConnectionsPage />);
  const buttons = await screen.findAllByRole<HTMLButtonElement>('button', { name: '接続を解除' });
  fireEvent.click(buttons[0]);
  await act(async () => {});
  expect(buttons.every(button => button.disabled)).toBe(true);
  fireEvent.click(buttons[1]);
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
  expect(mocks.revokeGrant).toHaveBeenCalledExactlyOnceWith({ clientId: grant.client.id });
  await act(async () => finish({ error: null }));
  expect(await screen.findByText(secondGrant.client.name)).toBeTruthy();
  expect(screen.queryByText(grant.client.name)).toBeNull();
  expect(mocks.listGrants).toHaveBeenCalledTimes(2);
});

it.each([null, { grants: [] }])(
  'keeps a non-array list result (%j) distinct from a verified empty list after an uncertain revoke',
  async (data) => {
    mocks.listGrants.mockResolvedValueOnce({ error: null, data: [grant] })
      .mockResolvedValueOnce({ error: null, data })
      .mockResolvedValueOnce({ error: null, data: [] });
    mocks.confirm.mockResolvedValueOnce(true);
    mocks.revokeGrant.mockRejectedValueOnce(new Error('private uncertain revoke outcome'));

    render(<AiConnectionsPage />);
    await screen.findByText(grant.client.name);
    fireEvent.click(screen.getByRole('button', { name: '接続を解除' }));
    fireEvent.click(await screen.findByRole('button', { name: '接続一覧を再取得' }));

    expect(await screen.findByText('接続一覧を取得できませんでした')).toBeTruthy();
    expect(screen.queryByText(emptyMessage)).toBeNull();
    expect(screen.queryByText(grant.client.name)).toBeNull();
    expect(screen.queryByRole('button', { name: '接続を解除' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));

    expect(await screen.findByText(emptyMessage)).toBeTruthy();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.revokeGrant).toHaveBeenCalledExactlyOnceWith({ clientId: grant.client.id });
    expect(mocks.listGrants).toHaveBeenCalledTimes(3);
  },
);

it('guides a first-time connection without starting authorization or changing an existing grant', async () => {
  vi.clearAllMocks();
  mocks.listGrants.mockResolvedValueOnce({ error: null, data: [] });
  render(<AiConnectionsPage />);

  expect(await screen.findByText('接続中のAIアプリはありません。')).toBeTruthy();
  const setup = screen.getByRole('region', { name: 'AIアプリとの接続手順' });
  expect(within(setup).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    '利用するAIアプリの連携設定に、CareRecordの接続先を登録して接続を開始します。',
    'CareRecordで本人確認を行い、そのAIアプリへの接続を許可します。',
    'この画面に許可したAIアプリが表示されることを確認します。',
  ]);
  expect(within(setup).getByText(/接続済みでも、使える機能は事業所の設定と本人の権限によって異なります/)).toBeTruthy();
  expect(within(setup).queryByRole('button')).toBeNull();
  expect(within(setup).queryByRole('link')).toBeNull();
  expect(mocks.listGrants).toHaveBeenCalledTimes(1);
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.revokeGrant).not.toHaveBeenCalled();
});

it('shows a confirmed connection date in JST across the UTC year boundary', async () => {
  mocks.listGrants.mockResolvedValueOnce({
    error: null,
    data: [{ ...grant, granted_at: '2026-12-31T15:05:00Z' }],
  });

  render(<AiConnectionsPage />);

  expect(await screen.findByText('接続日: 2027/1/1')).toBeTruthy();
  expect(screen.queryByText('接続日: 2026/12/31')).toBeNull();
  expect(mocks.listGrants).toHaveBeenCalledTimes(1);
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.revokeGrant).not.toHaveBeenCalled();
});
