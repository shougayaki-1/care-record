import { describe, expect, it } from 'vitest';
import {
  evaluateAttendanceAccess as evaluateSyntheticAttendanceAccess,
  type ResolvedAttendanceAccess as SyntheticAttendanceRequest,
} from '../features/attendance-v2/access/accessPolicy';

const userChannels = ['web', 'api', 'mcp'] as const;
const officeTarget = { tenantMatches: true, sameOffice: true, isSelf: false };
const approver = { active: true, officeMembership: true, grants: ['approve'] } as const;
const ordinary: SyntheticAttendanceRequest = {
  channel: 'web',
  capability: 'view-detail',
  mode: 'formal',
  projection: 'current',
  stage: { phase: 'admit' },
  modeVersion: 3,
  resultVersion: 5,
  actor: { active: true, officeMembership: true, grants: ['view-detail'] },
  target: officeTarget,
};

describe.each(userChannels)('#285 shared attendance access, %s synthetic adapter', (channel) => {
  const decide = (update: Partial<SyntheticAttendanceRequest> = {}) =>
    evaluateSyntheticAttendanceAccess({ ...ordinary, channel, ...update });

  it('permits a scoped ordinary detail read without conferring a different capability', () => {
    expect(decide()).toEqual({ sharedGate: 'passes', projection: 'existing-scope' });
    expect(decide({ capability: 'approve' })).toEqual({ sharedGate: 'denies', reason: 'capability' });
    expect(decide({ projection: undefined })).toEqual({ sharedGate: 'denies', reason: 'projection' });
    for (const roleLabel of ['owner', 'manager', 'super_admin']) {
      const legacy = { ...ordinary.actor, roleLabel, grants: [] };
      expect(decide({ actor: legacy })).toEqual({ sharedGate: 'denies', reason: 'capability' });
    }
  });

  it('distinguishes self read and correction from access to another worker', () => {
    const actor = { ...ordinary.actor, grants: ['view-own', 'request-own-correction'] } as const;
    expect(decide({ actor, capability: 'view-own', target: { ...officeTarget, isSelf: true } })).toMatchObject({ sharedGate: 'passes' });
    expect(decide({ actor, capability: 'request-own-correction' })).toMatchObject({ sharedGate: 'denies', reason: 'scope' });
    expect(decide({ actor, capability: 'edit-other' })).toMatchObject({ sharedGate: 'denies', reason: 'capability' });
  });

  it('permits only explicitly scoped minimum employer totals; never other-office detail', () => {
    const target = {
      ...officeTarget, sameOffice: false, employerLinkVerified: true, aggregateScopeGranted: true, aggregateProjection: 'minimum-totals',
      disclosure: { resultVersion: 5, minimumGroupSize: 3, fixedSelection: true, history: 'complete-all-channels',
        current: { releaseKey: 'fixed', members: ['a','b','c'] }, previous: [] },
    } as const;
    const actor = { ...ordinary.actor, grants: ['view-employer-total', 'view-detail'] } as const;
    const update = { actor, target, capability: 'view-employer-total' } as const;
    expect(decide(update)).toEqual({ sharedGate: 'passes', projection: 'minimum-totals' });
    expect(decide({ ...update, capability: 'view-detail' })).toMatchObject({ sharedGate: 'denies', reason: 'scope' });
    expect(decide({ ...update, target: { ...target, employerLinkVerified: undefined } })).toMatchObject({ sharedGate: 'denies', reason: 'scope' });
    expect(decide({ ...update, target: { ...target, aggregateScopeGranted: false } })).toMatchObject({ sharedGate: 'denies', reason: 'scope' });
    expect(decide({ ...update, target: { ...target, tenantMatches: false } })).toMatchObject({ sharedGate: 'denies', reason: 'scope' });
    expect(decide({ ...update, target: { ...target, aggregateProjection: 'contains-detail' } })).toMatchObject({
      sharedGate: 'denies', reason: 'projection',
    });
  });

  it('keeps OFF and emergency stop closed, even when underlying scope permits a historical read', () => {
    for (const mode of [undefined, 'off', 'emergency-stop'] as const) {
      expect(decide({ mode, projection: 'historical' })).toMatchObject({ sharedGate: 'denies', reason: 'unavailable' });
    }
  });

  it('limits normal stop to authorized historical reads', () => {
    expect(decide({ mode: 'normal-stop', projection: 'historical' })).toMatchObject({ sharedGate: 'passes' });
    expect(decide({ mode: 'normal-stop', projection: 'current' })).toMatchObject({ sharedGate: 'denies', reason: 'projection' });
    expect(decide({ mode: 'normal-stop', projection: 'historical', capability: 'approve', actor: approver })).toMatchObject({
      sharedGate: 'denies', reason: 'unavailable',
    });
    expect(decide({
      mode: 'normal-stop', projection: 'historical', actor: { ...ordinary.actor, officeMembership: false },
    })).toMatchObject({ sharedGate: 'denies', reason: 'scope' });
  });

  it('keeps comparison separate from approval, finalization and formal export', () => {
    expect(decide({ mode: 'comparison', projection: 'comparison' })).toMatchObject({ sharedGate: 'passes' });
    expect(decide({ mode: 'comparison', projection: 'current' })).toMatchObject({ sharedGate: 'denies' });
    for (const capability of ['approve', 'finalize', 'export-formal'] as const) {
      expect(decide({
        mode: 'comparison', capability, actor: { ...ordinary.actor, grants: [capability] },
        finalResultCurrent: true, formalPayrollUseApproved: true, separationPermits: true,
      })).toMatchObject({ sharedGate: 'denies', reason: 'unavailable' });
    }
  });

  it('requires explicit separation evidence and distinguishes self-approval', () => {
    const input = { actor: approver, capability: 'approve', target: { ...officeTarget, isSelf: true } } as const;
    expect(decide({ ...input, selfApprovalPermits: true })).toMatchObject({ sharedGate: 'denies', reason: 'separation' });
    expect(decide({ ...input, separationPermits: true })).toMatchObject({ sharedGate: 'denies', reason: 'separation' });
    expect(decide({ ...input, separationPermits: true, selfApprovalPermits: true })).toMatchObject({ sharedGate: 'passes' });
  });

  it('rechecks current authorization after a permitted admission', () => {
    const update = { actor: approver, capability: 'approve', separationPermits: true } as const;
    expect(decide(update)).toMatchObject({ sharedGate: 'passes' });
    for (const phase of ['execute', 'commit'] as const) {
      const stage = { phase, expectedModeVersion: 3, expectedResultVersion: 5 };
      expect(decide({ ...update, stage })).toMatchObject({ sharedGate: 'passes' });
      expect(decide({ ...update, stage, actor: { ...approver, active: false } })).toMatchObject({ sharedGate: 'denies', reason: 'scope' });
      expect(decide({ ...update, stage, actor: { ...approver, grants: [] } })).toMatchObject({ sharedGate: 'denies', reason: 'capability' });
      expect(decide({ ...update, stage, modeVersion: 4 })).toMatchObject({ sharedGate: 'denies', reason: 'stale' });
      expect(decide({ ...update, stage, resultVersion: 6 })).toMatchObject({ sharedGate: 'denies', reason: 'stale' });
      expect(decide({ ...update, stage, mode: 'normal-stop' })).toMatchObject({ sharedGate: 'denies', reason: 'unavailable' });
    }
  });

  it('keeps formal output independent of a completed calculation or ordinary roles', () => {
    const exportOnly = {
      capability: 'export-formal', actor: { ...ordinary.actor, grants: ['export-formal'] }, separationPermits: true,
    } as const;
    expect(decide({ ...exportOnly, finalResultCurrent: true })).toMatchObject({
      sharedGate: 'denies', reason: 'formal-export-prerequisites',
    });
    expect(decide({ ...exportOnly, formalPayrollUseApproved: true })).toMatchObject({
      sharedGate: 'denies', reason: 'formal-export-prerequisites',
    });
    expect(decide({ ...exportOnly, finalResultCurrent: true, formalPayrollUseApproved: true })).toMatchObject({
      sharedGate: 'passes',
    });
  });
});

it('#455 handoff: a synthetic recalculation is re-checked at execution and before committing', () => {
  const job: SyntheticAttendanceRequest = {
    ...ordinary, channel: 'job', mode: 'comparison', capability: 'recalculate',
    actor: { ...ordinary.actor, grants: ['recalculate'] },
  };
  expect(evaluateSyntheticAttendanceAccess(job)).toMatchObject({ sharedGate: 'passes' });
  expect(evaluateSyntheticAttendanceAccess({ ...job, channel: 'api' })).toMatchObject({ sharedGate: 'denies', reason: 'capability' });
  expect(evaluateSyntheticAttendanceAccess({ ...ordinary, channel: 'job' })).toMatchObject({ sharedGate: 'denies', reason: 'capability' });
  for (const phase of ['execute', 'commit'] as const) {
    const stage = { phase, expectedModeVersion: 3, expectedResultVersion: 5 };
    expect(evaluateSyntheticAttendanceAccess({ ...job, stage, mode: 'emergency-stop' })).toMatchObject({
      sharedGate: 'denies', reason: 'unavailable',
    });
    expect(evaluateSyntheticAttendanceAccess({ ...job, stage, mode: 'normal-stop' })).toMatchObject({
      sharedGate: 'denies', reason: 'unavailable',
    });
    expect(evaluateSyntheticAttendanceAccess({ ...job, stage, modeVersion: 4 })).toMatchObject({ sharedGate: 'denies', reason: 'stale' });
  }
});
