// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ listGrants: vi.fn(), revokeGrant: vi.fn(), confirm: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { oauth: {
  listGrants: mocks.listGrants,
  revokeGrant: mocks.revokeGrant,
} } } }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));

import AiConnectionsPage from './page';

afterEach(cleanup);

it('shows how to reconnect a removed AI app without reconnecting it automatically', async () => {
  mocks.listGrants
    .mockResolvedValueOnce({ error: null, data: [{
      client: { id: 'synthetic-client', name: 'テストAIアプリ', uri: 'https://client.invalid' },
      scopes: [],
      granted_at: '2026-12-21T00:00:00Z',
    }] })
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
