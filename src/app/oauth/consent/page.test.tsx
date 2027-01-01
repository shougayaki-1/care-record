// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), rpc: vi.fn(), details: vi.fn(),
  decide: vi.fn(), finalize: vi.fn(), prepare: vi.fn(), consume: vi.fn(),
  request: vi.fn(), replace: vi.fn(), refresh: vi.fn(), redirect: vi.fn(),
}));
const router = { replace: mocks.replace, refresh: mocks.refresh };
const params = new URLSearchParams();
vi.mock('next/navigation', () => ({ redirect: mocks.redirect, useRouter: () => router, useSearchParams: () => params }));
vi.mock('@/utils/supabase/auth', () => ({
  getAuthedUser: mocks.getUser,
  createSessionClient: async () => ({ rpc: mocks.rpc, auth: { oauth: { getAuthorizationDetails: mocks.details } } }),
}));
vi.mock('./actions', () => ({ decideMcpAuthorization: mocks.decide, finalizeMcpReauth: mocks.finalize, prepareMcpReauth: mocks.prepare }));
vi.mock('@/app/actions/auth', () => ({ consumeStepUpGrantCookie: mocks.consume }));
vi.mock('@/hooks/useReauth', () => ({ useReauth: () => ({ requestReauth: mocks.request, reauthDialog: null }) }));

import McpConsentPage from './page';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ id: 'synthetic-user' });
});
afterEach(cleanup);

it('keeps the endpoint, scopes, transfer warning and explicit approval or denial under a semantic title', async () => {
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.details.mockResolvedValue({ error: null, data: {
    authorization_id: 'synthetic-request', client: { name: '合成AI' },
    redirect_uri: 'https://synthetic.invalid/callback', scope: 'openid',
  } });
  render(await McpConsentPage({ searchParams: Promise.resolve({ authorization_id: 'synthetic-request' }) }));
  expect(screen.getByRole('heading', { level: 1, name: 'AIアプリとの接続を確認' })).toBeTruthy();
  expect(screen.getByText('https://synthetic.invalid/callback')).toBeTruthy();
  expect(screen.getByText('openid')).toBeTruthy();
  expect(screen.getByText(/接続先のAIサービスに送られます/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '接続を許可' })).toHaveProperty('value', 'approve');
  expect(screen.getByRole('button', { name: '許可しない' })).toHaveProperty('value', 'deny');
  expect(mocks.decide).not.toHaveBeenCalled();
});

it('keeps the reauthentication step explicit and blocks approval before it', async () => {
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  mocks.request.mockResolvedValue(null);
  render(await McpConsentPage({ searchParams: Promise.resolve({ authorization_id: 'synthetic-request' }) }));
  expect(screen.getByRole('heading', { level: 1, name: 'AIアプリへの接続' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '接続を許可' })).toBeNull();
  expect(mocks.request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '本人確認を始める' }));
  expect(mocks.request).toHaveBeenCalledWith('mcp_connection', { next: '/oauth/consent?authorization_id=synthetic-request' });
  expect(mocks.details).not.toHaveBeenCalled();
});
