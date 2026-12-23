import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateCanonicalIdentityReceipt, type CanonicalIdentityReceipt } from '../identity-canonical/model';
import { readMcpSettingsFromOAuth, type AttendanceMcpTransportSources } from './readMcpSettingsFromOAuth';

vi.mock('server-only', () => ({}));

type Admission = NonNullable<Awaited<ReturnType<AttendanceMcpTransportSources['resolveCurrentAdmission']>>>;

const uuid = (n: number) => `15200000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const org = uuid(1);
const otherOrg = uuid(2);
const actor = uuid(3);
const employer = uuid(6);
const office = uuid(7);
const person = uuid(8);
const approver = uuid(9);
const period = { from: '2026-12-01', until: '2027-01-01' };
const scope = { kind: 'office-settings', organizationId: org, officeId: office, employerId: employer, period } as const;
const officeCanonical = {
  employer: 1, staff: null, employment: null, payroll: null, assignment: null, account: null, accountAuthority: null, incident: null, binding: 2,
};
const actorFact = {
  actorId: actor, personId: person, identityVersion: 2, active: true, officeMembership: true,
  organizationId: org, officeId: office, employerId: employer,
  canonical: { ...officeCanonical, staff: 3, employment: 4, assignment: 5, account: 6, accountAuthority: 7 },
};
const selector = { organization_id: org };
const binding = { actor, office, connector: 'fixture-connection', generation: 7 };
const modeVersion = 6;
const resultVersion = 2;
const grantVersion = 5;
const consentVersion = 3;
const workspaceId = 'fixture-workspace';
const admission: Admission = {
  oauth: {
    active: true, accountId: actor, sessionId: uuid(4), clientId: uuid(5),
    connectorId: binding.connector, connectionGeneration: binding.generation,
  },
  privilege: {
    origin: 'direct-human', nowJstDate: '2026-12-22', nowEpochSeconds: 1797897600,
    mode: 'formal', modeVersion, resultVersion, actor: actorFact,
    target: { scope, identityVersion: 4, canonical: officeCanonical, authoritativePeriod: period },
    grant: {
      id: uuid(10), version: grantVersion, active: true, validity: period, scope,
      grantee: actorFact, operation: 'read-office-settings', relation: 'office',
      issuedByPersonId: approver, issuedAtJst: '2026-12-20', issuanceDecisionId: uuid(11),
      basis: { kind: 'direct', id: uuid(12), version: 3 },
    },
    basis: {
      designation: {
        organizationId: org, employerId: employer, id: uuid(12), version: 3, active: true, validity: period,
        holder: {
          ...actorFact, actorId: uuid(13), personId: approver, canonical: { ...actorFact.canonical, staff: 8, assignment: 9, account: 10, accountAuthority: 11 },
        },
        employerDecisionId: uuid(14),
      },
    },
    mcpPermit: {
      active: true, actorId: actor, actorIdentityVersion: actorFact.identityVersion,
      operation: 'read-office-settings', scope, consentVersion, connectionVersion: binding.generation,
    },
  },
  consentLink: { version: consentVersion, revision: 'fixture-consent-r1' },
  settingsAccess: {
    selection: { ...binding, workspaceId },
    actor: { active: true, officeMembership: true, grants: ['configure'] },
    target: { tenantMatches: true, sameOffice: true, isSelf: false },
    mode: 'formal', modeVersion, resultVersion, grantVersion,
    capabilityEnabled: true, consentRevision: 'fixture-consent-r1', settingsRevision: 'fixture-settings-r2',
    consent: {
      active: true, identityConfirmationCurrent: true, binding,
      grants: [{ operation: 'read', disclosure: 'non-personal-settings' }],
      independentlyApprovedSensitiveClasses: [],
    },
  },
};
const response = {
  workspaceId, officeId: office,
  settingsRevision: admission.settingsAccess.settingsRevision, workRules: 'needs-review', calculationSettings: 'verified',
} as const;
const unavailable = { state: 'unavailable' };
const permitted = { state: 'available', workRules: 'needs-review', calculationSettings: 'verified' };

function fixture(initial: Admission | null = admission, latest: Admission | null = initial) {
  return {
    resolveCurrentAdmission: vi.fn<AttendanceMcpTransportSources['resolveCurrentAdmission']>()
      .mockResolvedValueOnce(initial).mockResolvedValueOnce(latest),
    readAuthorizedSettings: vi.fn<AttendanceMcpTransportSources['readAuthorizedSettings']>().mockResolvedValue(response),
  };
}

beforeEach(() => vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());

describe('MCP OAuth boundary for office settings (#286)', () => {
  it('uses one scoped read between independent admission and read-back, and projects only two statuses', async () => {
    const sources = fixture();
    const result = await readMcpSettingsFromOAuth(selector, sources);
    expect(result).toEqual(permitted);
    expect(sources.resolveCurrentAdmission).toHaveBeenNthCalledWith(1, org, { phase: 'admit' });
    const pin = {
      oauth: admission.oauth, effectiveOn: admission.privilege.nowJstDate, workspaceId,
      grant: expect.objectContaining({
        phase: 'admit', channel: 'mcp', operation: 'read-office-settings', relation: 'office',
        actorId: actor, actorPersonId: person, boundary: 'static-settings', scope, mcpConsentVersion: consentVersion,
        actorCanonical: actorFact.canonical, targetCanonical: officeCanonical,
      }),
    };
    expect(sources.readAuthorizedSettings).toHaveBeenCalledExactlyOnceWith(pin, response.settingsRevision);
    expect(sources.resolveCurrentAdmission).toHaveBeenNthCalledWith(2, org, { phase: 'execute', admitted: pin });
    expect(sources.resolveCurrentAdmission.mock.invocationCallOrder[0]).toBeLessThan(sources.readAuthorizedSettings.mock.invocationCallOrder[0]);
    expect(sources.readAuthorizedSettings.mock.invocationCallOrder[0]).toBeLessThan(sources.resolveCurrentAdmission.mock.invocationCallOrder[1]);
    expect(JSON.stringify(result)).not.toMatch(/fixture-|15200000/);
  });

  it('pins a copy of every canonical component given to the reader', async () => {
    const sources = fixture();
    await expect(readMcpSettingsFromOAuth(selector, sources)).resolves.toEqual(permitted);
    const [pin] = sources.readAuthorizedSettings.mock.calls[0];
    expect(pin.grant.actorCanonical).not.toBe(actorFact.canonical);
    expect(pin.grant.targetCanonical).not.toBe(officeCanonical);
    expect(Object.isFrozen(pin.grant.actorCanonical)).toBe(true);
    expect(Object.isFrozen(pin.grant.targetCanonical)).toBe(true);
    expect(Object.isFrozen(pin.grant.scope.period)).toBe(true);
  });

  it('does not evaluate input or sources while OFF, and has no implicit provider', async () => {
    const sources = fixture();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    const input = { get organization_id(): never { throw new Error('must not evaluate'); } };
    expect(await readMcpSettingsFromOAuth(input, sources)).toEqual(unavailable);
    expect(sources.resolveCurrentAdmission).not.toHaveBeenCalled();
    expect(sources.readAuthorizedSettings).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    expect(await readMcpSettingsFromOAuth(selector)).toEqual(unavailable);
  });

  it.each([
    null, {}, { organization_id: 'invalid' },
    { ...selector, actor }, { ...selector, staffId: 'not-an-office-target' },
    { ...selector, operation: 'approve' }, { ...selector, connector: binding.connector },
  ])('only accepts the organization selector, never a permission or identity from the model', async input => {
    const sources = fixture();
    expect(await readMcpSettingsFromOAuth(input, sources)).toEqual(unavailable);
    expect(sources.resolveCurrentAdmission).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...admission, privilege: { ...admission.privilege, target: {
      ...admission.privilege.target, scope: { ...scope, organizationId: otherOrg },
    } } },
    { ...admission, privilege: { ...admission.privilege, actor: { ...actorFact, actorId: otherOrg } } },
    { ...admission, privilege: { ...admission.privilege, actor: { ...actorFact, personId: '' } } },
    { ...admission, privilege: { ...admission.privilege, actor: { ...actorFact, personId: otherOrg } } },
    { ...admission, privilege: { ...admission.privilege, grant: { ...admission.privilege.grant, version: 0 } } },
    { ...admission, oauth: { ...admission.oauth, connectionGeneration: 0 } },
    { ...admission, oauth: { ...admission.oauth, active: false } },
    { ...admission, privilege: { ...admission.privilege, mcpPermit: undefined } },
    { ...admission, privilege: { ...admission.privilege, basis: {} } },
    { ...admission, privilege: { ...admission.privilege, origin: 'service-job' } },
    { ...admission, privilege: { ...admission.privilege, grant: { ...admission.privilege.grant, operation: 'attendance-finalize' } } },
    { ...admission, consentLink: { ...admission.consentLink, version: 8 } },
  ])('never reads settings for an untrusted/incorrect OAuth or canonical grant projection', async initial => {
    const sources = fixture(initial as Admission | null);
    expect(await readMcpSettingsFromOAuth(selector, sources)).toEqual(unavailable);
    expect(sources.readAuthorizedSettings).not.toHaveBeenCalled();
  });

  it.each([
    { mode: 'comparison' },
    { mode: 'normal-stop' },
    { mode: 'emergency-stop' },
    { capabilityEnabled: false },
    { actor: { ...admission.settingsAccess.actor, grants: ['view-own'] } },
    { target: { ...admission.settingsAccess.target, sameOffice: false } },
    { consent: undefined },
    { consent: { ...admission.settingsAccess.consent!, binding: { ...binding, generation: 6 } } },
  ] satisfies Partial<Admission['settingsAccess']>[])(
    'requires the existing organization/consent/stop controls even with a matching common grant', async access => {
      const sources = fixture({ ...admission, settingsAccess: { ...admission.settingsAccess, ...access } });
      expect(await readMcpSettingsFromOAuth(selector, sources)).toEqual(unavailable);
      expect(sources.readAuthorizedSettings).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    { ...admission, oauth: { ...admission.oauth, sessionId: otherOrg } },
    { ...admission, oauth: { ...admission.oauth, clientId: otherOrg } },
    { ...admission, privilege: { ...admission.privilege, actor: { ...actorFact, personId: otherOrg } } },
    { ...admission, privilege: { ...admission.privilege, actor: { ...actorFact, identityVersion: 8 } } },
    {
      ...admission, privilege: {
        ...admission.privilege,
        actor: { ...actorFact, canonical: { ...actorFact.canonical, account: 9, accountAuthority: 9 } },
        grant: { ...admission.privilege.grant, grantee: { ...actorFact, canonical: { ...actorFact.canonical, account: 9, accountAuthority: 9 } } },
      },
    },
    { ...admission, privilege: { ...admission.privilege, target: {
      ...admission.privilege.target, scope: { ...scope, employerId: otherOrg },
    } } },
    { ...admission, privilege: { ...admission.privilege, target: { ...admission.privilege.target, identityVersion: 8 } } },
    {
      ...admission, privilege: {
        ...admission.privilege,
        target: { ...admission.privilege.target, canonical: { ...officeCanonical, binding: 8 } },
      },
    },
    { ...admission, privilege: { ...admission.privilege, basis: { designation: {
      ...admission.privilege.basis.designation!, active: false,
    } } } },
    { ...admission, privilege: { ...admission.privilege, nowJstDate: '2026-12-23' } },
    {
      ...admission, privilege: { ...admission.privilege, grant: { ...admission.privilege.grant, version: 8 } },
      settingsAccess: { ...admission.settingsAccess, grantVersion: 8 },
    },
    {
      ...admission, oauth: { ...admission.oauth, connectionGeneration: 8 },
      privilege: { ...admission.privilege, mcpPermit: { ...admission.privilege.mcpPermit!, connectionVersion: 8 } },
      settingsAccess: {
        ...admission.settingsAccess, selection: { ...admission.settingsAccess.selection, generation: 8 },
        consent: { ...admission.settingsAccess.consent!, binding: { ...binding, generation: 8 } },
      },
    },
    { ...admission, settingsAccess: { ...admission.settingsAccess, consentRevision: 'renewed-consent' } },
    { ...admission, settingsAccess: { ...admission.settingsAccess, capabilityEnabled: false } },
  ] satisfies (Admission | null)[])('discards a read if any current binding or consent changes, even after valid admission',
    async latest => {
      const sources = fixture(admission, latest);
      expect(await readMcpSettingsFromOAuth(selector, sources)).toEqual(unavailable);
      expect(sources.readAuthorizedSettings).toHaveBeenCalledTimes(1);
      expect(sources.resolveCurrentAdmission).toHaveBeenCalledTimes(2);
    },
  );

  it('holds a pending read across delegated revocation or a recovered identity link, keeping the former assignment intact', async () => {
    const authDate = admission.privilege.nowJstDate;
    const stamp = (id: string, version: number, from = period.from, until: string | null = null) => ({
      id, version, from, until, registeredAt: '2026-11-25T00:00:00Z', approvedAt: '2026-11-26T00:00:00Z',
    });
    const prior: CanonicalIdentityReceipt = {
      scope: {
        organizationId: org, employerId: employer, staffId: uuid(15), employmentContractId: uuid(16),
        payrollContractId: uuid(17), assignmentId: uuid(18), date: '2026-12-21',
      },
      actorId: actor, personId: person, authorizationDate: authDate, legacyStaffId: uuid(19),
      employer: stamp(employer, 1), staff: stamp(uuid(15), 3), employment: stamp(uuid(16), 4), payroll: stamp(uuid(17), 1),
      assignment: stamp(uuid(18), 4, period.from, authDate), account: stamp(uuid(20), 100),
      actorAuthorityVersion: 1, incidentVersion: null,
    };
    const afterTransfer: CanonicalIdentityReceipt = {
      ...prior, scope: { ...prior.scope, assignmentId: uuid(21), date: authDate },
      assignment: stamp(uuid(21), 5, authDate),
    };
    const beforeState = structuredClone(prior);
    const previous = validateCanonicalIdentityReceipt(prior, prior.scope, actor, authDate);
    const current = validateCanonicalIdentityReceipt(afterTransfer, afterTransfer.scope, actor, authDate);
    expect(previous.status).toBe('available');
    expect(current.status).toBe('available');
    if (previous.status !== 'available' || current.status !== 'available') throw new Error('invalid synthetic identity chain');
    expect(current.receipt).toMatchObject({ personId: previous.receipt.personId,
      scope: { employerId: previous.receipt.scope.employerId, staffId: previous.receipt.scope.staffId } });
    expect(current.receipt.assignment.id).not.toBe(previous.receipt.assignment.id);

    // The same OAuth account can appear in a separate employer's identity
    // scope. It cannot make employer A's evidence or grant valid in B.
    const outside = fixture();
    const outsideEmployment = { ...afterTransfer.scope, organizationId: otherOrg, employerId: uuid(22) };
    expect(validateCanonicalIdentityReceipt(afterTransfer, outsideEmployment, actor, authDate)).toEqual({ status: 'unavailable' });
    expect(await readMcpSettingsFromOAuth({ organization_id: otherOrg }, outside)).toEqual(unavailable);
    expect(outside.readAuthorizedSettings).not.toHaveBeenCalled();

    const designation = admission.privilege.basis.designation!;
    const manager = { ...designation.holder, personId: uuid(23), actorId: uuid(24) };
    const delegation = {
      id: uuid(25), active: true, version: 8, validity: period, manager,
      sourceDesignationId: designation.id, sourceDesignationVersion: designation.version,
      scope, operation: 'read-office-settings', relation: 'office', delegationDecisionId: uuid(26),
    } as const;

    function fromValidatedIdentity(receipt: CanonicalIdentityReceipt, delegationActive: boolean): Admission {
      const identity = validateCanonicalIdentityReceipt(receipt, afterTransfer.scope, actor, authDate);
      if (identity.status !== 'available') throw new Error('invalid synthetic current identity');
      const checked = identity.receipt;
      const provenActor = {
        ...actorFact, actorId: checked.actorId, personId: checked.personId,
        canonical: {
          ...actorFact.canonical, employer: checked.employer.version, staff: checked.staff.version,
          employment: checked.employment.version, payroll: checked.payroll.version, assignment: checked.assignment.version,
          account: checked.account.version, accountAuthority: checked.actorAuthorityVersion, incident: checked.incidentVersion,
        },
      };
      return {
        ...admission,
        privilege: {
          ...admission.privilege, nowJstDate: checked.authorizationDate, actor: provenActor,
          grant: {
            ...admission.privilege.grant, grantee: provenActor, issuedByPersonId: manager.personId,
            basis: { kind: 'delegated', id: delegation.id, version: delegation.version },
          },
          basis: { designation, delegation: { ...delegation, active: delegationActive } },
        },
      };
    }

    let fresh = fromValidatedIdentity(afterTransfer, true);
    expect(await readMcpSettingsFromOAuth(selector, fixture(fresh))).toEqual(permitted);
    // The independent effective-history count must not be ordered against the account row version.
    const recovered = { ...afterTransfer, actorAuthorityVersion: 3 };
    const revoked = () => fromValidatedIdentity(afterTransfer, false);
    const afterConflictCleared = () => fromValidatedIdentity(recovered, true);
    for (const refresh of [revoked, afterConflictCleared]) {
      fresh = fromValidatedIdentity(afterTransfer, true);
      const source = fixture(fresh);
      const entered = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<typeof response>();
      source.resolveCurrentAdmission.mockReset().mockImplementation(async () => fresh);
      source.readAuthorizedSettings.mockImplementationOnce(async () => { entered.resolve(); return finish.promise; });
      const pending = readMcpSettingsFromOAuth(selector, source);
      expect(await Promise.race([entered.promise.then(() => true), pending.then(() => false)])).toBe(true);
      fresh = refresh();
      finish.resolve(response);
      expect(await pending).toEqual(unavailable);
      expect(source.readAuthorizedSettings).toHaveBeenCalledTimes(1);
      expect(source.resolveCurrentAdmission).toHaveBeenCalledTimes(2);
      const [pinned] = source.readAuthorizedSettings.mock.calls[0];
      expect(pinned.grant.actorCanonical.account).toBe(100);
      expect(pinned.grant.actorCanonical.accountAuthority).toBe(1);
    }

    const freshAfterRecovery = afterConflictCleared();
    expect(freshAfterRecovery.privilege.actor.canonical.account).toBe(afterTransfer.account.version);
    expect(freshAfterRecovery.privilege.actor.canonical.accountAuthority).toBe(3);
    expect(await readMcpSettingsFromOAuth(selector, fixture(freshAfterRecovery))).toEqual(permitted);
    expect(prior).toEqual(beforeState);
  });

  it('discards a read from an unrelated office without returning existence, identifiers or values', async () => {
    const sources = fixture();
    sources.readAuthorizedSettings.mockResolvedValue({ ...response, officeId: 'outside-office' });
    expect(await readMcpSettingsFromOAuth(selector, sources)).toEqual(unavailable);
  });

  it('does not continue reading if the switch turns OFF while authorization or data is pending', async () => {
    const starts = fixture();
    starts.resolveCurrentAdmission.mockReset().mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return admission;
    });
    expect(await readMcpSettingsFromOAuth(selector, starts)).toEqual(unavailable);
    expect(starts.readAuthorizedSettings).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    const reading = fixture();
    reading.readAuthorizedSettings.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return response;
    });
    expect(await readMcpSettingsFromOAuth(selector, reading)).toEqual(unavailable);
    expect(reading.resolveCurrentAdmission).toHaveBeenCalledTimes(1);
  });

  it('normalizes failures without retrying or including provider or scope information', async () => {
    const starts = fixture();
    starts.resolveCurrentAdmission.mockReset().mockRejectedValue(new Error('internal fixture'));
    expect(await readMcpSettingsFromOAuth(selector, starts)).toEqual(unavailable);
    expect(starts.resolveCurrentAdmission).toHaveBeenCalledTimes(1);
    const reading = fixture();
    reading.readAuthorizedSettings.mockRejectedValue(new Error('internal fixture'));
    expect(await readMcpSettingsFromOAuth(selector, reading)).toEqual(unavailable);
    expect(reading.readAuthorizedSettings).toHaveBeenCalledTimes(1);
  });
});
