import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCanonicalIdentityDecision, readCanonicalIdentityDecision } from './manageCanonicalIdentity';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), db: vi.fn(), rpc: vi.fn(), password: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.auth, createSessionClient: mocks.db }));

const organizationId = '70000000-0000-4000-8000-000000001001';
const decisionId = '70000000-0000-4000-8000-000000001002';
const actorId = '70000000-0000-4000-8000-000000001003';
const request = { organizationId, decisionId };
const reauthToken = 'a'.repeat(43);
const review = {
  state: 'ready', operation: 'register', effectiveFrom: '2027-01-01',
  effectiveUntil: '2027-02-01', legacyStaffDisplay: '試験職員', modeVersion: 7,
} as const;
const unavailable = { state: 'unavailable' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  mocks.auth.mockResolvedValue({ id: actorId });
  mocks.password.mockResolvedValue({ data: true, error: null });
  mocks.db.mockResolvedValue({ rpc: (name: string, input: unknown) => name === 'current_user_has_password'
    ? mocks.password() : mocks.rpc(name, input) });
});
afterEach(() => vi.unstubAllEnvs());

describe('canonical identity Web issuer boundary', () => {
  it('does not authenticate or read data when OFF or when unsolicited identity claims are supplied', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    expect(await readCanonicalIdentityDecision(request)).toEqual(unavailable);
    expect(await applyCanonicalIdentityDecision({ ...request, expectedModeVersion: 7, reauthToken })).toEqual(unavailable);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    expect(await readCanonicalIdentityDecision({ ...request, actorId })).toEqual(unavailable);
    expect(await applyCanonicalIdentityDecision({ ...request, expectedModeVersion: 7, approved: true })).toEqual(unavailable);
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it('only discloses the selected admitted decision and does not return private refs', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...review, ...request, actorId }, error: null });
    expect(await readCanonicalIdentityDecision(request)).toEqual({ ...review, canReauthenticateWithPassword: true });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('get_attendance_v2_identity_setup_decision',
      { p_organization_id: organizationId, p_decision_id: decisionId });
  });

  it('allows only a read-only review when scoped password step-up is unavailable', async () => {
    mocks.password.mockResolvedValue({ data: false, error: null });
    mocks.rpc.mockResolvedValue({ data: { ...review, ...request, actorId }, error: null });
    expect(await readCanonicalIdentityDecision(request)).toEqual({ ...review, canReauthenticateWithPassword: false });
  });

  it.each([
    null, { actorId: '70000000-0000-4000-8000-000000001009' },
    { decisionId: '70000000-0000-4000-8000-000000001009' },
    { organizationId: '70000000-0000-4000-8000-000000001009' },
    { personId: '70000000-0000-4000-8000-000000001009' },
    { effectiveUntil: review.effectiveFrom },
  ])('does not disclose missing, malformed or unrelated review: %j', async (bad) => {
    mocks.rpc.mockResolvedValue({ data: bad === null ? null : { ...review, ...request, actorId, ...bad }, error: null });
    expect(await readCanonicalIdentityDecision(request)).toEqual(unavailable);
  });

  it('stops before contacting the database if runtime is turned OFF during session validation', async () => {
    mocks.auth.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return { id: actorId };
    });
    expect(await applyCanonicalIdentityDecision({ ...request, expectedModeVersion: 7, reauthToken })).toEqual(unavailable);
    expect(mocks.db).not.toHaveBeenCalled();
  });

  it('returns only the observed result from the atomic RPC with the exact reviewed mode version', async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    expect(await applyCanonicalIdentityDecision({ ...request, expectedModeVersion: 7, reauthToken })).toEqual({ state: 'applied' });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('apply_attendance_v2_identity_setup_decision',
      { p_organization_id: organizationId, p_decision_id: decisionId, p_expected_mode_version: 7, p_reauth_token: reauthToken });
  });

  it('clearly distinguishes an explicit refusal from transport uncertainty without retry', async () => {
    const apply = { ...request, expectedModeVersion: 7, reauthToken };
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null }).mockRejectedValueOnce(new Error('transport details'));
    expect(await applyCanonicalIdentityDecision(apply)).toEqual(unavailable);
    expect(await applyCanonicalIdentityDecision(apply)).toEqual({ state: 'unknown' });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it('does not return old approval evidence or say a write did not occur after a late stop', async () => {
    mocks.rpc.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return { data: { ...review, ...request, actorId }, error: null };
    });
    expect(await readCanonicalIdentityDecision(request)).toEqual(unavailable);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    mocks.rpc.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return { data: true, error: null };
    });
    expect(await applyCanonicalIdentityDecision({ ...request, expectedModeVersion: 7, reauthToken })).toEqual({ state: 'unknown' });
  });
});
