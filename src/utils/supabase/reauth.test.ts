import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ from: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), attempt: vi.fn(), limited: vi.fn() }));
vi.mock('./auth', () => ({ getAuthedUser: async () => ({ id: 'user', email: 'user@example.com', sessionId: 'browser-session' }) }));
vi.mock('./serviceRole', () => ({ serviceRoleForServerSessions: () => ({ from: mocks.from }) }));
vi.mock('./loginAttempts', () => ({ isLoginRateLimited: mocks.limited, recordLoginAttempt: mocks.attempt }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { signInWithPassword: mocks.signIn, signOut: mocks.signOut } }) }));
import {
  consumeReauthGrant, issueReauthGrant, issueGrantToken,
  issueAttendanceV2IdentitySetupDecisionReauth, issueAttendanceV2PrivilegeDecisionReauth, issueAttendanceV2OnboardingDecisionReauth, issueAttendanceV2SetupModeDecisionReauth,
  issueAttendanceV2OfficeSettingsGrantReviewReauth, issueAttendanceV2OfficeSourceSelectionDecisionReauth,
} from './reauth';
beforeEach(() => { vi.resetAllMocks(); mocks.limited.mockResolvedValue(false); mocks.signOut.mockResolvedValue({ error: null }); });
describe('password reauth and existing grant guarantees', () => {
  it('logs out only its temporary verifier session, retaining the browser session', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: { id: 'user' }, session: {} }, error: null });
    mocks.from.mockReturnValue({ insert: async () => ({ error: null }) });
    await issueReauthGrant('account_email_change', 'password');
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
  it('records a wrong password and issues no proof', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: null, session: null }, error: { code: 'invalid_credentials' } });
    await expect(issueReauthGrant('account_delete', 'wrong')).rejects.toThrow('失敗');
    expect(mocks.attempt).toHaveBeenCalledWith('user@example.com', 'failure'); expect(mocks.from).not.toHaveBeenCalled();
  });
  it('rate-limits password verification without sending more Auth requests', async () => {
    mocks.limited.mockResolvedValue(true);
    await expect(issueReauthGrant('account_delete', 'password')).rejects.toThrow('試行回数');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });
  it('rejects forged/reused/expired grants while matching user, session and purpose atomically', async () => {
    const query = { update: vi.fn(() => query), eq: vi.fn(() => query), is: vi.fn(() => query), gt: vi.fn(() => query),
      select: vi.fn(() => query), maybeSingle: async () => ({ data: null, error: null }) };
    mocks.from.mockReturnValue(query);
    await expect(consumeReauthGrant('account_password_change', 'expired')).rejects.toThrow('無効');
    expect(query.eq).toHaveBeenCalledWith('user_id', 'user');
    expect(query.eq).toHaveBeenCalledWith('auth_session_id', 'browser-session');
    expect(query.eq).toHaveBeenCalledWith('purpose', 'account_password_change');
    expect(query.is).toHaveBeenCalledWith('used_at', null);
    expect(query.gt).toHaveBeenCalledWith('expires_at', expect.any(String));
  });
});

describe('fixed attendance v2 password proof boundaries', () => {
  const organizationId = '05700000-0000-4000-9000-000000000001';
  const decisionId = '05700000-0000-4000-9000-000000000002';
  const reviewId = '05700000-0000-4000-9000-000000000003';

  it.each(['attendance_v2_identity_setup_decision', 'attendance_v2_privilege_decision',
    'attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
    'attendance_v2_privilege_bootstrap_review', 'attendance_v2_privilege_bootstrap_register', 'attendance_v2_setup_mode_decision',
  'attendance_v2_office_settings_grant_review', 'attendance_v2_office_source_selection_decision'] as const)(
    'denies unscoped issuance and consumption of %s before database/auth access', async purpose => {
      await expect(issueReauthGrant(purpose, 'synthetic-only')).rejects.toThrow('不正');
      await expect(issueGrantToken(purpose, 'user', 'browser-session')).rejects.toThrow('不正');
      await expect(consumeReauthGrant(purpose, 'x'.repeat(43))).rejects.toThrow('再認証');
      expect(mocks.signIn).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    },
  );

  it('stores exact disjoint target columns and only the proof hash', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: { id: 'user' }, session: {} }, error: null });
    const insert = vi.fn(async () => ({ error: null }));
    mocks.from.mockReturnValue({ insert });
    const password = 'fixture-not-a-real-password';
    const a = await issueAttendanceV2IdentitySetupDecisionReauth(password, { organizationId, decisionId, modeVersion: 3 });
    const b = await issueAttendanceV2PrivilegeDecisionReauth(password, { organizationId, decisionId, reviewId });
    expect(insert).toHaveBeenCalledTimes(2);
    const common = { attendance_v2_organization_id: organizationId, attendance_v2_decision_id: decisionId,
      user_id: 'user', auth_session_id: 'browser-session', token_hash: expect.stringMatching(/^[a-f0-9]{64}$/u) };
    expect(insert).toHaveBeenNthCalledWith(1, expect.objectContaining({
      ...common, purpose: 'attendance_v2_identity_setup_decision',
      attendance_v2_mode_version: 3, attendance_v2_review_id: null,
    }));
    expect(insert).toHaveBeenNthCalledWith(2, expect.objectContaining({
      ...common, purpose: 'attendance_v2_privilege_decision',
      attendance_v2_mode_version: null, attendance_v2_review_id: reviewId,
    }));
    const persisted = JSON.stringify(insert.mock.calls);
    expect(persisted).not.toContain(password);
    expect(persisted).not.toContain(a.token);
    expect(persisted).not.toContain(b.token);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('binds all onboarding review/register conclusions to distinct proof purposes', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: { id: 'user' }, session: {} }, error: null });
    const insert = vi.fn(async () => ({ error: null }));
    mocks.from.mockReturnValue({ insert });
    const purposes = ['attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
      'attendance_v2_privilege_bootstrap_review', 'attendance_v2_privilege_bootstrap_register'] as const;
    for (const purpose of purposes) {
      await issueAttendanceV2OnboardingDecisionReauth(purpose, 'synthetic', { organizationId, decisionId, reviewId });
      expect(insert).toHaveBeenLastCalledWith(expect.objectContaining({ purpose,
        attendance_v2_organization_id: organizationId, attendance_v2_decision_id: decisionId, attendance_v2_review_id: reviewId,
        attendance_v2_mode_version: null, user_id: 'user', auth_session_id: 'browser-session' }));
    }
  });

  it('uses a dedicated scoped proof for a reviewed setup window transition', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: { id: 'user' }, session: {} }, error: null });
    const insert = vi.fn(async () => ({ error: null }));
    mocks.from.mockReturnValue({ insert });
    const result = await issueAttendanceV2SetupModeDecisionReauth('synthetic', { organizationId, decisionId, reviewId });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      purpose: 'attendance_v2_setup_mode_decision', user_id: 'user', auth_session_id: 'browser-session',
      attendance_v2_organization_id: organizationId, attendance_v2_decision_id: decisionId,
      attendance_v2_review_id: reviewId, attendance_v2_mode_version: null,
    }));
    expect(JSON.stringify(insert.mock.calls)).not.toContain(result.token);
  });

  it('pins separate office grant review and office settings configuration proofs', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: { id: 'user' }, session: {} }, error: null });
    const insert = vi.fn(async () => ({ error: null }));
    mocks.from.mockReturnValue({ insert });
    const scope = { organizationId, decisionId, reviewId };
    await issueAttendanceV2OfficeSettingsGrantReviewReauth('synthetic', scope);
    await issueAttendanceV2OfficeSourceSelectionDecisionReauth('synthetic', scope);
    expect(insert).toHaveBeenCalledTimes(2);
    for (const [index, purpose] of ['attendance_v2_office_settings_grant_review', 'attendance_v2_office_source_selection_decision'].entries()) {
      expect(insert).toHaveBeenNthCalledWith(index + 1, expect.objectContaining({
        purpose, user_id: 'user', auth_session_id: 'browser-session', attendance_v2_organization_id: organizationId,
        attendance_v2_decision_id: decisionId, attendance_v2_review_id: reviewId, attendance_v2_mode_version: null,
      }));
    }
  });

  it('rejects malformed scope before attempting to verify a password', async () => {
    await expect(issueAttendanceV2IdentitySetupDecisionReauth('x', { organizationId, decisionId, modeVersion: NaN })).rejects.toThrow('不正');
    await expect(issueAttendanceV2PrivilegeDecisionReauth('x', { organizationId, decisionId, reviewId: '' })).rejects.toThrow('不正');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });
});
