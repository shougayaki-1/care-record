import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  session: vi.fn(), rpc: vi.fn(), proof: vi.fn(), allowed: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: mocks.session }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2OnboardingDecisionReauth: mocks.proof }));
import { buildAttendanceV2PrivilegeBootstrapActions } from './bootstrapActions';

const id = (n: number) => `f0850020-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = { organizationId: id(1), caseId: id(2) };
const ready = (stage: 'register' | 'review') => ({
  status: 'ready', stage, action: 'initial', caseId: id(2), reviewId: id(3),
  employerLabel: '合成使用者', officeLabel: '合成事業所', recipientLabel: '合成責任者',
  validFrom: '2026-12-22', validUntil: '2026-12-23', expiresAt: '2026-12-22T18:00:00+09:00',
  canReauthenticateWithPassword: true,
});
const response = (data: unknown) => ({ data, error: null });
const proof = 'p'.repeat(43);
const credential = { ...scope, reviewId: id(3), password: 'fixture-only' };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ rpc: mocks.rpc });
  mocks.allowed.mockReturnValue(true);
  mocks.proof.mockResolvedValue({ token: proof, expiresAt: 'fixture-only' });
});
const build = (lane: 'formal' | 'setup-only') => buildAttendanceV2PrivilegeBootstrapActions(lane, mocks.allowed);

it('keeps disabled setup completely disconnected from Web adapter and password provider', async () => {
  mocks.allowed.mockReturnValue(false);
  await expect(build('setup-only').register(credential)).resolves.toEqual({ status: 'denied' });
  expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.proof).not.toHaveBeenCalled();
});

it('maps the setup-only human confirmation to setup RPCs and never discloses the proof', async () => {
  mocks.rpc.mockResolvedValueOnce(response({ ...ready('review'), intakeId: id(5) })).mockResolvedValueOnce(response({ status: 'confirmed' }));
  await expect(build('setup-only').confirmReviewFromIntake({ organizationId: id(1), intakeId: id(5), reviewId: id(3), password: 'fixture-only' }))
    .resolves.toEqual({ status: 'confirmed' });
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
    'attendance_v2_privilege_bootstrap_inbox_setup', 'attendance_v2_privilege_bootstrap_review_from_intake_setup',
  ]);
  expect(mocks.proof).toHaveBeenCalledWith('attendance_v2_privilege_bootstrap_review', 'fixture-only',
    { organizationId: id(1), decisionId: id(2), reviewId: id(3) });
});

it('does not treat a recovery DTO as ready in the setup-only lane', async () => {
  mocks.rpc.mockResolvedValueOnce(response({ ...ready('register'), action: 'recover' }));
  await expect(build('setup-only').register(credential)).resolves.toEqual({ status: 'denied' });
  expect(mocks.proof).not.toHaveBeenCalled();
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it('keeps formal routing separate and treats a post-dispatch failure as unknown without replay', async () => {
  mocks.rpc.mockResolvedValueOnce(response(ready('register'))).mockRejectedValueOnce(new Error('fixture network'));
  await expect(build('formal').register(credential)).resolves.toEqual({ status: 'unknown' });
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
    'read_attendance_v2_privilege_bootstrap', 'register_attendance_v2_privilege_bootstrap',
  ]);
});

it('never attempts registration after the setup guard closes while proof is being issued', async () => {
  mocks.rpc.mockResolvedValueOnce(response(ready('register')));
  mocks.proof.mockImplementationOnce(async () => {
    mocks.allowed.mockReturnValue(false);
    return { token: proof, expiresAt: 'fixture-only' };
  });
  await expect(build('setup-only').register(credential)).resolves.toEqual({ status: 'held' });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it('does not accept a root reference alongside the opaque setup intake receipt', async () => {
  await expect(build('setup-only').confirmReviewFromIntake({
    organizationId: id(1), intakeId: id(5), reviewId: id(3), password: 'fixture-only', independentBasisId: id(6),
  })).resolves.toEqual({ status: 'denied' });
  expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.proof).not.toHaveBeenCalled();
});
