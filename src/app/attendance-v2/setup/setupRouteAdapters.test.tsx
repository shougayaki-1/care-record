import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SetupControl from './control/[decisionId]/page';
import IdentityCases from './identity/[purpose]/page';
import IdentityDetail from './identity/[purpose]/[intentId]/[reviewId]/page';
import OfficeInbox from './office/page';
import OfficeCase from './office/[caseId]/page';
import Responsible from './responsible/[decisionId]/page';

const mocks = vi.hoisted(() => ({
  getAuthedUser: vi.fn(), createSessionClient: vi.fn(), rpc: vi.fn(), from: vi.fn(),
  issueModeProof: vi.fn(), issueOfficeProof: vi.fn(), issueOnboardingProof: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('synthetic not found'); } }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.getAuthedUser, createSessionClient: mocks.createSessionClient }));
vi.mock('@/utils/supabase/reauth', () => ({
  issueAttendanceV2SetupModeDecisionReauth: mocks.issueModeProof,
  issueAttendanceV2PrivilegeDecisionReauth: mocks.issueOfficeProof,
  issueAttendanceV2OnboardingDecisionReauth: mocks.issueOnboardingProof,
}));

const id = (n: number) => `a6908000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const organizationId = id(1), sessionId = id(2), controlId = id(3), reviewId = id(4), intentId = id(5);
const sourceId = id(6), intakeId = id(7), caseId = id(8), responsibleId = id(9), basisId = id(10);
const operator = id(11), reviewer = id(12), signer = id(13);
const from = '2027-02-01', until = '2027-05-01', expiresAt = '2027-04-01T00:00:00Z';
const token = 'S'.repeat(43);
const password = 'synthetic-only';
const caseCode = 'EXAMPLE-101';
const officeLabels = { employerLabel: '合成雇用主', officeLabel: '合成事業所', recipientLabel: '合成責任者' };
const select = (decisionId: string) => ({ params: Promise.resolve({ decisionId }) });
const detail = (purpose: 'review' | 'register') => ({ params: Promise.resolve({ purpose, intentId, reviewId }) });
const selection = (purpose: 'review' | 'register') => ({ params: Promise.resolve({ purpose }) });
const office = { params: Promise.resolve({ caseId }) };
const form = (intent: string, withPassword = true) => {
  const data = new FormData();
  data.set('confirm', intent);
  if (withPassword) data.set('password', password);
  return data;
};

let actor: string, activeOffice: string, business: 'off' | 'setup-only';
let officeStage: 'prepare' | 'review' | 'register' | 'done';
let identityStage: 'start' | 'review' | 'register' | 'done';
let registrationResponseLost: boolean, proofRevoked: boolean;
function dbRow(name: string, args: Record<string, unknown>) {
  if (name === 'current_user_has_password') return !proofRevoked;
  if ((args.p_org_id ?? args.p_organization_id) !== organizationId || activeOffice !== organizationId) return null;
  if (name === 'review_attendance_v2_setup_mode_decision' && actor === operator && business === 'off') {
    return { status: 'ready', review: { decisionId: controlId, reviewId, action: 'start', organizationLabel: officeLabels.officeLabel,
      expectedModeVersion: 3, reviewExpiresAt: expiresAt, canReauthenticateWithPassword: true } };
  }
  if (name === 'apply_attendance_v2_setup_mode_decision' && actor === operator && business === 'off') {
    business = 'setup-only';
    return { status: 'applied', reviewId, modeVersion: 4 };
  }
  if (business !== 'setup-only') return { status: 'denied' };
  if (name === 'attendance_v2_privilege_bootstrap_inbox_setup') {
    if (officeStage === 'prepare' && actor === operator) return { status: 'ready', action: 'initial', stage: 'prepare',
      intakeId, ...officeLabels, validUntil: until, expiresAt };
    if ((officeStage === 'review' && actor === reviewer) || (officeStage === 'register' && actor === operator)) {
      return { status: 'ready', action: 'initial', stage: officeStage, intakeId, caseId, reviewId, ...officeLabels,
        validFrom: from, validUntil: until, expiresAt, canReauthenticateWithPassword: true };
    }
    return { status: 'denied' };
  }
  if (name === 'attendance_v2_privilege_bootstrap_prepare_from_intake_setup' && officeStage === 'prepare' && actor === operator) {
    officeStage = 'review';
    return { status: 'prepared', caseId };
  }
  if (name === 'attendance_v2_privilege_bootstrap_review_from_intake_setup' && officeStage === 'review' && actor === reviewer) {
    officeStage = 'register';
    return { status: 'confirmed' };
  }
  if (name === 'read_attendance_v2_privilege_bootstrap_setup' && officeStage === 'register' && actor === operator) {
    return { status: 'ready', action: 'initial', stage: 'register', caseId, reviewId, ...officeLabels, validFrom: from,
      validUntil: until, expiresAt, canReauthenticateWithPassword: true };
  }
  if (name === 'register_attendance_v2_privilege_bootstrap_setup' && officeStage === 'register' && actor === operator) {
    officeStage = 'done';
    return { status: 'registered', decisionId: responsibleId };
  }
  if (name === 'review_attendance_v2_setup_initial_responsible' && officeStage === 'done' && actor === signer) {
    return { status: 'ready', review: { decisionId: responsibleId, reviewId, action: 'initial', permission: null,
      ...officeLabels, validFrom: from, validUntil: until, scopeFrom: from, scopeUntil: until,
      reviewExpiresAt: expiresAt, canReauthenticateWithPassword: true } };
  }
  if (name === 'apply_attendance_v2_setup_initial_responsible' && officeStage === 'done' && actor === signer) return { status: 'applied', reviewId };
  const purpose = args.p_purpose;
  if (name === 'list_attendance_v2_identity_onboarding') {
    if (purpose === 'register' && actor === operator && identityStage === 'start') return { organizationId, purpose,
      cases: [{ caseCode, expiresAt, state: 'start', sourceId, sourceVersion: 2 }] };
    if (purpose === identityStage && ((actor === reviewer && purpose === 'review') || (actor === operator && purpose === 'register'))) {
      return { organizationId, purpose, cases: [{ caseCode, expiresAt, state: purpose, intentId, reviewId }] };
    }
    return null;
  }
  if (name === 'prepare_attendance_v2_identity_onboarding' && actor === operator && identityStage === 'start') {
    identityStage = 'review';
    return { intentId, reviewId };
  }
  if (name === 'get_attendance_v2_identity_onboarding' && purpose === identityStage &&
      ((actor === reviewer && purpose === 'review') || (actor === operator && purpose === 'register'))) {
    return { organizationId, purpose, intentId, reviewId, caseCode, expiresAt,
      verifiedReviewBasis: purpose === 'review' ? basisId : null, employerBasisId: id(15), issuerBasisId: id(16), issuerValidUntil: until,
      operatorIdentityBasisId: id(17), operatorEmploymentBasisId: id(18), operatorEffectiveFrom: from, operatorEffectiveUntil: until,
      reviewerIdentityBasisId: id(19), reviewerEmploymentBasisId: id(20), reviewerEffectiveFrom: from, reviewerEffectiveUntil: until,
      signerIdentityBasisId: id(21), signerEmploymentBasisId: id(22), signerEffectiveFrom: from, signerEffectiveUntil: until };
  }
  if (name === 'review_attendance_v2_identity_onboarding' && actor === reviewer && identityStage === 'review') {
    identityStage = 'register';
    return true;
  }
  if (name === 'register_attendance_v2_identity_onboarding' && actor === operator && identityStage === 'register') {
    identityStage = 'done';
    if (registrationResponseLost) throw new Error('synthetic transport interrupted after dispatch');
    return true;
  }
  return { status: 'denied' };
}

describe('setup Web routes with the actual server adapters and a synthetic RPC boundary', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', 'true');
    actor = operator;
    activeOffice = organizationId;
    business = 'off';
    officeStage = 'prepare';
    identityStage = 'start';
    registrationResponseLost = false;
    proofRevoked = false;
    mocks.rpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => ({ data: dbRow(name, args), error: null }));
    mocks.getAuthedUser.mockImplementation(async () => ({ id: actor, sessionId }));
    mocks.createSessionClient.mockResolvedValue({ rpc: mocks.rpc, from: mocks.from });
    mocks.from.mockImplementation(() => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: { last_organization_id: activeOffice }, error: null }),
    }) }) }));
    for (const proof of [mocks.issueModeProof, mocks.issueOfficeProof, mocks.issueOnboardingProof]) {
      proof.mockResolvedValue({ token, expiresAt });
    }
  });
  afterEach(() => vi.unstubAllEnvs());

  it('makes no auth or RPC calls when disabled, even with the normal runtime enabled', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', 'false');
    for (const route of [() => SetupControl(select(controlId)), OfficeInbox, () => OfficeCase(office),
      () => Responsible(select(responsibleId)), () => IdentityCases(selection('register')), () => IdentityDetail(detail('review'))]) {
      await expect(route()).rejects.toThrow('synthetic not found');
    }
    expect(mocks.getAuthedUser).not.toHaveBeenCalled();
    expect(mocks.createSessionClient).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('selects a protected identity case and uses independent review before a separately authenticated registration', async () => {
    business = 'setup-only';
    const listed = await IdentityCases(selection('register'));
    const markup = renderToStaticMarkup(listed);
    expect(markup).toContain(caseCode);
    expect(markup).not.toContain(sourceId);
    expect(markup).not.toContain(sessionId);
    expect(await listed.props.cases[0].startAction('ready', form('start-identity-case', false))).toBe('prepared');
    expect(mocks.rpc).toHaveBeenCalledWith('prepare_attendance_v2_identity_onboarding', {
      p_organization_id: organizationId, p_source_id: sourceId, p_source_version: 2,
    });
    await expect(IdentityDetail(detail('review'))).rejects.toThrow('synthetic not found');
    await expect(IdentityDetail(detail('register'))).rejects.toThrow('synthetic not found');
    actor = reviewer;
    const decision = await IdentityDetail(detail('review'));
    expect(renderToStaticMarkup(decision)).toContain(caseCode);
    expect(renderToStaticMarkup(decision)).not.toContain(basisId);
    expect(await decision.props.confirmAction('ready', form('confirm-identity-case-review'))).toBe('confirmed');
    expect(mocks.rpc).toHaveBeenCalledWith('review_attendance_v2_identity_onboarding', {
      p_organization_id: organizationId, p_intent_id: intentId, p_review_id: reviewId, p_reauth_token: token, p_independent_basis_id: basisId,
    });
    actor = operator;
    const registration = await IdentityDetail(detail('register'));
    expect(await registration.props.confirmAction('ready', form('register-identity-case'))).toBe('registered');
    expect(mocks.issueOnboardingProof.mock.calls.map(([name]) => name)).toEqual([
      'attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
    ]);
  });

  it('does not confirm from an old workspace or unverified password; a lost post-write receipt is unknown and emitted once', async () => {
    business = 'setup-only';
    identityStage = 'register';
    const registration = await IdentityDetail(detail('register'));
    const submission = form('register-identity-case');
    activeOffice = id(99);
    mocks.rpc.mockClear();
    expect(await registration.props.confirmAction('ready', submission)).toBe('denied');
    expect(mocks.rpc).not.toHaveBeenCalled();
    activeOffice = organizationId;
    proofRevoked = true;
    expect(renderToStaticMarkup(await IdentityDetail(detail('register')))).not.toContain('type="password"');
    expect(await registration.props.confirmAction('ready', submission)).toBe('denied');
    expect(mocks.issueOnboardingProof).not.toHaveBeenCalled();
    proofRevoked = false;
    registrationResponseLost = true;
    expect(await registration.props.confirmAction('ready', submission)).toBe('unknown');
    expect(mocks.rpc.mock.calls.filter(([name]) => name === 'register_attendance_v2_identity_onboarding')).toHaveLength(1);
  });

  it('runs the isolated control, office intake/review/registration, and only then the separate initial designation', async () => {
    await expect(OfficeInbox()).rejects.toThrow('synthetic not found');
    const control = await SetupControl(select(controlId));
    expect(await control.props.confirmAction('ready', form('start-setup-only'))).toBe('started');
    const original = await OfficeInbox();
    expect(await original.props.prepareAction('ready', form('prepare-office-intake', false))).toBe('prepared');
    await expect(Responsible(select(responsibleId))).rejects.toThrow('synthetic not found');
    actor = reviewer;
    const evaluation = await OfficeInbox();
    expect(await evaluation.props.confirmAction('ready', form('confirm-setup-review'))).toBe('confirmed');
    actor = operator;
    expect(renderToStaticMarkup(await OfficeInbox())).toContain('/attendance-v2/setup/office/');
    const registration = await OfficeCase(office);
    expect(await registration.props.confirmAction('ready', form('register-setup-case'))).toBe('forwarded');
    await expect(Responsible(select(responsibleId))).rejects.toThrow('synthetic not found');
    actor = signer;
    const designation = await Responsible(select(responsibleId));
    const markup = renderToStaticMarkup(designation);
    expect(markup).not.toContain(sessionId);
    expect(markup).not.toMatch(/href="\/app|給与.*計算|MCP|月次確定/);
    expect(await designation.props.confirmAction('ready', form('designate-initial-responsible'))).toBe('designated');
    expect(mocks.rpc.mock.calls.filter(([name]) => String(name).startsWith('apply_')).map(([name]) => name)).toEqual([
      'apply_attendance_v2_setup_mode_decision', 'apply_attendance_v2_setup_initial_responsible',
    ]);
    expect(mocks.rpc.mock.calls.find(([name]) => name === 'attendance_v2_privilege_bootstrap_review_from_intake_setup')?.[1]).toEqual({
      p_org_id: organizationId, p_intake_id: intakeId, p_review_id: reviewId, p_token: token,
    });
  });
});
