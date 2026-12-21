import { describe, expect, it } from 'vitest';
import { evaluateSyntheticMcpConsent, type SyntheticMcpRequest } from '../../scripts/testing/attendance-v2-mcp-consent';

const binding = { actor: 'fictional-worker', office: 'fictional-office', connector: 'fictional-connector', generation: 4 };
const settingsConsent = {
  active: true,
  identityConfirmationCurrent: true,
  binding,
  grants: [{ operation: 'read', disclosure: 'non-personal-settings' }],
  independentlyApprovedSensitiveClasses: [],
} as const;
const settingsRead: SyntheticMcpRequest = {
  sharedGate: 'passes',
  capabilityEnabled: true,
  requestedBinding: binding,
  consent: settingsConsent,
  operation: 'read',
  disclosure: 'non-personal-settings',
};
const reviewConsent = {
  ...settingsConsent,
  grants: [{ operation: 'apply-change', disclosure: 'non-personal-settings' }],
} as const;

const confirmation = {
  ...binding,
  operation: 'apply-change',
  disclosure: 'non-personal-settings',
  candidateRevision: 'synthetic-revision-2',
  unused: true,
  current: true,
} as const;

const applyChange: SyntheticMcpRequest = {
  ...settingsRead,
  operation: 'apply-change',
  consent: reviewConsent,
  candidateRevision: 'synthetic-revision-2',
  browserConfirmation: confirmation,
};

describe('#286 additive MCP consent, synthetic fixtures only', () => {
  it('allows an explicitly enabled settings read only after the shared gate has passed', () => {
    expect(evaluateSyntheticMcpConsent(settingsRead)).toEqual({ permittedByMcpFixture: true });
    expect(evaluateSyntheticMcpConsent({ ...settingsRead, sharedGate: undefined })).toEqual({
      permittedByMcpFixture: false, reason: 'shared-gate',
    });
    expect(evaluateSyntheticMcpConsent({ ...settingsRead, capabilityEnabled: false })).toMatchObject({ reason: 'consent' });
    expect(evaluateSyntheticMcpConsent({ ...settingsRead, consent: undefined })).toMatchObject({ reason: 'consent' });
  });

  it.each(['connector', 'office', 'actor', 'generation'] as const)('requires the same current %s as the consent', (key) => {
    const wrong = key === 'generation' ? { generation: 3 } : { [key]: 'fictional-other' };
    expect(evaluateSyntheticMcpConsent({ ...settingsRead, requestedBinding: { ...binding, ...wrong } })).toMatchObject({ reason: 'consent' });
  });

  it('requires currently active consent and current identity confirmation', () => {
    for (const update of [{ active: false }, { identityConfirmationCurrent: false }]) {
      expect(evaluateSyntheticMcpConsent({ ...settingsRead, consent: { ...settingsConsent, ...update } })).toMatchObject({ reason: 'consent' });
    }
  });

  it('does not conflate an action/class pairing, or a legacy grant with sensitive release', () => {
    for (const disclosure of ['pseudonymized', 'named-attendance', 'payroll', 'care-record'] as const) {
      const consent = { ...settingsConsent, grants: [{ operation: 'read', disclosure }] } as const;
      expect(evaluateSyntheticMcpConsent({ ...settingsRead, disclosure, consent })).toMatchObject({ reason: 'disclosure' });
    }

    const namedOnly = { ...settingsConsent, independentlyApprovedSensitiveClasses: ['named-attendance'] } as const;
    const namedRead = {
      ...settingsRead,
      disclosure: 'named-attendance',
      consent: { ...namedOnly, grants: [{ operation: 'read', disclosure: 'named-attendance' }] },
    } as const;
    expect(evaluateSyntheticMcpConsent(namedRead)).toEqual({ permittedByMcpFixture: true });
    expect(evaluateSyntheticMcpConsent({ ...namedRead, operation: 'draft' })).toMatchObject({ reason: 'disclosure' });
    expect(evaluateSyntheticMcpConsent({
      ...namedRead, disclosure: 'payroll', consent: { ...namedOnly, grants: [{ operation: 'read', disclosure: 'payroll' }] },
    })).toMatchObject({ reason: 'disclosure' });
  });

  it('does not return an unassessed or demonstrably over-detailed aggregate', () => {
    const request = {
      ...settingsRead,
      disclosure: 'non-personal-statistics',
      consent: { ...settingsConsent, grants: [{ operation: 'read', disclosure: 'non-personal-statistics' }] },
    } as const;
    expect(evaluateSyntheticMcpConsent(request)).toMatchObject({ reason: 'unsafe-summary' });
    expect(evaluateSyntheticMcpConsent({ ...request, safeSummary: false })).toMatchObject({ reason: 'unsafe-summary' });
    expect(evaluateSyntheticMcpConsent({ ...request, safeSummary: true })).toEqual({ permittedByMcpFixture: true });
  });

  it('binds a user confirmation to the exact operation, consent generation and candidate revision', () => {
    expect(evaluateSyntheticMcpConsent(applyChange)).toEqual({ permittedByMcpFixture: true });
    for (const update of [
      { unused: false }, { current: false }, { generation: 3 }, { actor: 'fictional-different-worker' },
      { operation: 'finalize' as const }, { disclosure: 'payroll' as const }, { candidateRevision: 'synthetic-revision-1' },
    ]) {
      expect(evaluateSyntheticMcpConsent({ ...applyChange, browserConfirmation: { ...confirmation, ...update } })).toMatchObject({
        reason: 'confirmation',
      });
    }
    expect(evaluateSyntheticMcpConsent({ ...applyChange, browserConfirmation: undefined })).toMatchObject({ reason: 'confirmation' });
    expect(evaluateSyntheticMcpConsent({ ...applyChange, sharedGate: 'denies' })).toMatchObject({ reason: 'shared-gate' });
  });

  it('does not model a real external send', () => {
    expect(evaluateSyntheticMcpConsent({ ...settingsRead, operation: 'external-send' })).toMatchObject({ reason: 'outside-scope' });
  });
});
