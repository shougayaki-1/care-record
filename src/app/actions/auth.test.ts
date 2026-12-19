import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ audit: vi.fn(), revoke: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ revokeCurrentSession: mocks.revoke }));
vi.mock('@/utils/supabase/audit', () => ({ recordAuditEvent: mocks.audit }));
vi.mock('@/utils/supabase/loginAttempts', () => ({}));
vi.mock('@/utils/supabase/reauth', () => ({}));
vi.mock('@/utils/supabase/stepupReauth', () => ({}));

import { ExpectedActionError } from '@/utils/errors';
import { recordLogout } from './auth';

beforeEach(() => {
  mocks.audit.mockReset().mockResolvedValue(undefined);
  mocks.revoke.mockReset().mockResolvedValue({ userId: 'user', sessionId: 'session' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('logout bookkeeping', () => {
  it('サーバー側の失効確認後にだけ成功を監査する', async () => {
    await recordLogout();
    expect(mocks.revoke).toHaveBeenCalledOnce();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: 'auth.logout', outcome: 'success', actorId: 'user', sessionId: 'session',
    }));
    expect(mocks.revoke.mock.invocationCallOrder[0]).toBeLessThan(mocks.audit.mock.invocationCallOrder[0]);
  });

  it('監査基盤の障害でもクライアント側の復旧を停止させない', async () => {
    mocks.audit.mockRejectedValue(new Error('synthetic audit detail'));
    await expect(recordLogout()).resolves.toBeUndefined();
    expect(mocks.revoke).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledExactlyOnceWith('[auth] failed to record auth audit');
  });

  it('未認証・または既に失効したセッションでは成功を監査しない', async () => {
    mocks.revoke.mockRejectedValueOnce(new ExpectedActionError('UNAUTHENTICATED', '認証が必要です'));
    mocks.revoke.mockResolvedValueOnce(null);

    await expect(recordLogout()).resolves.toBeUndefined();
    await expect(recordLogout()).resolves.toBeUndefined();

    expect(mocks.audit).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('失効の確認に失敗しても詳細を出さず、クライアント側の復旧は続ける', async () => {
    mocks.revoke.mockRejectedValue(new Error('synthetic database detail'));
    await expect(recordLogout()).resolves.toBeUndefined();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledExactlyOnceWith('[auth] logout session revocation could not be confirmed');
  });
});
