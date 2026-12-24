import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listIdentityOnboarding, prepareIdentityOnboarding, readIdentityOnboarding, registerIdentityOnboarding, reviewIdentityOnboarding } from './manageIdentityOnboarding';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), db: vi.fn(), rpc: vi.fn(), reauth: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.auth, createSessionClient: mocks.db }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2OnboardingDecisionReauth: mocks.reauth }));
const id = (n: number) => `70000000-7272-4000-8000-${String(n).padStart(12, '0')}`;
const request = { organizationId: id(1), intentId: id(2), reviewId: id(3) };
const preview = {
  ...request, purpose: 'review', caseCode: 'ONBOARD-001', verifiedReviewBasis: id(11), employerBasisId: id(4), issuerBasisId: id(5), issuerValidUntil: '2027-01-04',
  expiresAt: '2027-01-01T00:00:00+00:00', operatorIdentityBasisId: id(6), reviewerIdentityBasisId: id(7),
  operatorEmploymentBasisId: id(8), reviewerEmploymentBasisId: id(9), operatorEffectiveFrom: '2027-01-01',
  operatorEffectiveUntil: null, reviewerEffectiveFrom: '2027-01-01', reviewerEffectiveUntil: null,
  signerIdentityBasisId: id(12), signerEmploymentBasisId: id(13), signerEffectiveFrom: '2027-01-01', signerEffectiveUntil: null,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', 'true');
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
  mocks.auth.mockResolvedValue({ id: id(10) });
  mocks.db.mockResolvedValue({ rpc: mocks.rpc });
  mocks.reauth.mockResolvedValue({ token: 'u'.repeat(43), expiresAt: '2027-01-01T00:00:00Z' });
});

afterEach(() => vi.unstubAllEnvs());

describe('canonical identity independent onboarding', () => {
  it('separates business activation from the dedicated initial setup switch', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', 'false');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    expect(await readIdentityOnboarding({ ...request, purpose: 'review' })).toEqual({ state: 'unavailable' });
    expect(await registerIdentityOnboarding({ ...request, password: 'example only' })).toEqual({ state: 'unavailable' });
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it('stops before the database mutation if initial setup turns off during password verification', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: { ...preview, purpose: 'register' } });
    mocks.reauth.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', 'false');
      return { token: 'u'.repeat(43), expiresAt: '2027-01-01T00:00:00Z' };
    });
    expect(await registerIdentityOnboarding({ ...request, password: 'example only' })).toEqual({ state: 'unavailable' });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it('passes only the admitted opaque case reference back to the scoped prepare RPC', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { organizationId: id(1), purpose: 'register', cases: [{
      caseCode: 'ONBOARD-001', expiresAt: preview.expiresAt, state: 'start', sourceId: id(21), sourceVersion: 42,
    }] } }).mockResolvedValueOnce({ data: { intentId: id(2), reviewId: id(3) } });
    const listed = await listIdentityOnboarding({ organizationId: id(1), purpose: 'register' });
    expect(listed.state).toBe('available');
    expect(await prepareIdentityOnboarding({ organizationId: id(1), sourceId: id(21), sourceVersion: 42 }))
      .toEqual({ state: 'prepared', intentId: id(2), reviewId: id(3) });
    expect(mocks.rpc).toHaveBeenLastCalledWith('prepare_attendance_v2_identity_onboarding', {
      p_organization_id: id(1), p_source_id: id(21), p_source_version: 42,
    });
    expect(await prepareIdentityOnboarding({ organizationId: id(1), draft: { personId: id(23) } })).toEqual({ state: 'unavailable' });
  });

  it('does not expose an exact intake proof reference or admit another purpose list', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: preview }).mockResolvedValueOnce({
      data: { organizationId: id(1), purpose: 'review', cases: [{
        state: 'start', caseCode: 'ONBOARD-001', expiresAt: preview.expiresAt, sourceId: id(21), sourceVersion: 42,
      }] },
    });
    expect(await readIdentityOnboarding({ ...request, purpose: 'review' })).not.toHaveProperty('verifiedReviewBasis');
    expect(await listIdentityOnboarding({ organizationId: id(1), purpose: 'review' })).toEqual({ state: 'unavailable' });
  });

  it('holds foreign receipt or unexpected private account fields', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: { ...preview, reviewId: id(9) } })
      .mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: { ...preview, actorId: id(9) } });
    const select = { ...request, purpose: 'review' };
    expect(await readIdentityOnboarding(select)).toEqual({ state: 'unavailable' });
    expect(await readIdentityOnboarding(select)).toEqual({ state: 'unavailable' });
  });

  it('passes only the exact approved scope to password verification, then the proof to the own RPC', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: preview }).mockResolvedValueOnce({ data: true });
    const cmd = { ...request, password: 'example only' };
    expect(await reviewIdentityOnboarding(cmd)).toEqual({ state: 'applied' });
    expect(mocks.reauth).toHaveBeenCalledExactlyOnceWith('attendance_v2_identity_onboarding_review', 'example only',
      { organizationId: id(1), decisionId: id(2), reviewId: id(3) });
    expect(mocks.rpc).toHaveBeenLastCalledWith('review_attendance_v2_identity_onboarding', {
      p_organization_id: id(1), p_intent_id: id(2), p_review_id: id(3), p_independent_basis_id: id(11), p_reauth_token: 'u'.repeat(43),
    });
  });

  it('does not invoke admission or a general proof for the other action', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ data: { ...preview, purpose: 'register' } });
    expect(await registerIdentityOnboarding({ ...request, password: 'example only' })).toEqual({ state: 'unavailable' });
    expect(mocks.reauth).not.toHaveBeenCalled();
  });

  it('a transport error following true register dispatch is unknown, with no automatic retry', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: { ...preview, purpose: 'register' } })
      .mockRejectedValueOnce(new Error('example transport error'));
    expect(await registerIdentityOnboarding({ ...request, password: 'example only' })).toEqual({ state: 'unknown' });
    expect(mocks.reauth).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledTimes(3);
  });
});
