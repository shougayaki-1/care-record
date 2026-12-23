import { describe, expect, it } from 'vitest';
import { evaluateAttendanceAccess, type AttendanceCapability, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { ATTENDANCE_V2_SETUP_ONLY_MODE, isAttendanceV2SetupModeCurrent } from './setupPolicy';

const setupMode = ATTENDANCE_V2_SETUP_ONLY_MODE;
const exactVersion = 11;
const base: ResolvedAttendanceAccess = {
  channel: 'web', capability: 'view-own', mode: 'formal', projection: 'current',
  stage: { phase: 'admit' }, modeVersion: exactVersion, resultVersion: 13,
  actor: { active: true, officeMembership: true, grants: ['view-own'] },
  target: { tenantMatches: true, sameOffice: true, isSelf: true },
  separationPermits: true, formalPayrollUseApproved: true, finalResultCurrent: true,
};

describe('#285 setup mode boundary', () => {
  it.each(['register-initial-identity', 'register-office-binding', 'designate-initial-responsible'])(
    'only recognizes an exact setup epoch for %s', operation => {
      expect(isAttendanceV2SetupModeCurrent(setupMode, exactVersion, exactVersion, operation)).toBe(true);
      expect(isAttendanceV2SetupModeCurrent(setupMode, exactVersion, exactVersion - 1, operation)).toBe(false);
    },
  );

  it.each(['off', 'comparison', 'formal', 'normal-stop', 'emergency-stop', 'unknown', null, undefined])(
    'does not admit the setup path for mode %s', mode => {
      expect(isAttendanceV2SetupModeCurrent(mode, exactVersion, exactVersion, 'register-initial-identity')).toBe(false);
    },
  );

  it.each([0, -1, Number.MAX_SAFE_INTEGER + 1, Infinity, 1.5, '11', null])(
    'refuses an unissued or malformed setup epoch %s', modeVersion => {
      expect(isAttendanceV2SetupModeCurrent(setupMode, modeVersion, modeVersion, 'register-initial-identity')).toBe(false);
    },
  );

  it.each(['read-office-settings', 'issue', 'delegate', 'recover', 'replace', 'rebind',
    'enable-formal', 'enable-comparison', 'export-formal', 'payroll-simulate', 'recalculate', 'read-mcp', undefined])(
    'does not reclassify %s as initial setup', operation => {
      expect(isAttendanceV2SetupModeCurrent(setupMode, exactVersion, exactVersion, operation)).toBe(false);
    },
  );

  const operations = [
    'view-own', 'view-detail', 'view-employer-total', 'view-audit', 'request-own-correction',
    'edit-other', 'approve', 'finalize', 'reopen', 'simulate', 'export-formal', 'configure', 'recalculate',
  ] as const satisfies readonly AttendanceCapability[];
  const channels = ['web', 'api', 'mcp', 'job'] as const;
  it.each(channels)('legacy business policy denies every capability in setup mode via %s', channel => {
    // A runtime value can come from the database before a caller validates its DTO.
    const runtimeMode = setupMode as unknown as ResolvedAttendanceAccess['mode'];
    for (const capability of operations) {
      expect(evaluateAttendanceAccess({ ...base, mode: runtimeMode, channel, capability,
        actor: { ...base.actor, grants: [capability] } })).toEqual({ sharedGate: 'denies', reason: 'unavailable' });
    }
  });

  it('keeps the historical-only stop and existing off, comparison and formal behavior unchanged', () => {
    expect(evaluateAttendanceAccess({ ...base, mode: 'off' }).sharedGate).toBe('denies');
    expect(evaluateAttendanceAccess({ ...base, mode: 'emergency-stop', projection: 'historical' }).sharedGate).toBe('denies');
    expect(evaluateAttendanceAccess({ ...base, mode: 'comparison', projection: 'comparison' }).sharedGate).toBe('passes');
    expect(evaluateAttendanceAccess({ ...base, mode: 'comparison' }).sharedGate).toBe('denies');
    expect(evaluateAttendanceAccess(base).sharedGate).toBe('passes');
    expect(evaluateAttendanceAccess({ ...base, mode: 'normal-stop' }).sharedGate).toBe('denies');
    expect(evaluateAttendanceAccess({ ...base, mode: 'normal-stop', projection: 'historical' }).sharedGate).toBe('passes');
  });
});
