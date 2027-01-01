import type { ReauthPurpose } from '@/utils/reauthTypes';
import { describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

function makeChallengeQuery(result: { data: Row | null; error: { message: string } | null }) {
  const query = {
    update: vi.fn(() => query),
    eq: vi.fn(() => query),
    is: vi.fn(() => query),
    gt: vi.fn(() => query),
    select: vi.fn(() => query),
    maybeSingle: vi.fn(async () => result),
  };
  return query;
}

function makeInsertQuery(result: { error: { message: string } | null }) {
  return { insert: vi.fn(async () => result) };
}

const mocks = vi.hoisted(() => ({ createSessionClient: vi.fn(), from: vi.fn() }));

vi.mock('@/utils/supabase/auth', () => ({
  supabaseAdmin: { from: mocks.from },
  createSessionClient: mocks.createSessionClient,
  getAuthedUser: vi.fn(),
}));

import { beginStepUpReauth, completeStepUpReauth } from './stepupReauth';

describe('completeStepUpReauth', () => {
  it('rejects when the challenge nonce is unknown, expired, or already consumed', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'stepup_reauth_challenges') return makeChallengeQuery({ data: null, error: null });
      throw new Error(`unexpected table ${table}`);
    });

    await expect(completeStepUpReauth('bad-nonce', 'user-1', 'session-1'))
      .rejects.toThrow('再認証証明が無効または使用済みです');
  });

  it('rejects when the OAuth flow signed in as a different account than the one who started it', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'stepup_reauth_challenges') {
        return makeChallengeQuery({ data: { user_id: 'user-original', purpose: 'external_secret_change' }, error: null });
      }
      throw new Error(`unexpected table ${table}`);
    });

    await expect(completeStepUpReauth('nonce-1', 'user-switched', 'session-1'))
      .rejects.toThrow('選択したアカウントが元のログインアカウントと一致しません');
  });

  it('issues a reauth grant token when the challenge and session user match', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'stepup_reauth_challenges') {
        return makeChallengeQuery({ data: { user_id: 'user-1', purpose: 'organization_delete' }, error: null });
      }
      if (table === 'reauth_grants') return makeInsertQuery({ error: null });
      throw new Error(`unexpected table ${table}`);
    });

    const result = await completeStepUpReauth('nonce-1', 'user-1', 'session-1');
    expect(result.purpose).toBe('organization_delete');
    expect(typeof result.token).toBe('string');
    expect(result.token.length).toBeGreaterThan(0);
  });
});

it.each(['attendance_v2_identity_setup_decision', 'attendance_v2_privilege_decision',
  'attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
  'attendance_v2_privilege_bootstrap_review', 'attendance_v2_privilege_bootstrap_register', 'attendance_v2_setup_mode_decision',
  'attendance_v2_office_settings_grant_review', 'attendance_v2_office_source_selection_decision',
    'attendance_v2_formal_mode_decision', 'attendance_v2_ordinary_payroll_setup_decision'] as const)(
  'does not start unbound provider step-up for %s', async retired => {
    const purpose = retired as ReauthPurpose;
    mocks.createSessionClient.mockClear();
    await expect(beginStepUpReauth(purpose, 'google')).rejects.toThrow('不正');
    expect(mocks.createSessionClient).not.toHaveBeenCalled();
  },
);
