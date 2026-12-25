import { describe, expect, it, vi } from 'vitest';
import {
  canAppointAttendanceResponsible, canCreateAttendanceDelegation, canIssueAttendanceUseGrant, revalidateAttendanceUseGrant,
  type AttendanceUseGrant, type DesignationAppointment, type EmployerDesignation, type EmployerRatification,
  type PrivilegeDelegation,
} from './privilegeLifecycle';
import { type AttendancePrivilegeScope } from './privilegeScope';
import { evaluateAttendancePrivilegeUse, type AttendancePrivilegeReceipt, type AttendancePrivilegeUseInput } from './privilegeUse';
import { commitWithAttendancePrivilege } from './privilegeTransactions';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const date = '2026-12-22';
const period = { from: '2026-12-01', until: '2027-01-01' };
const site = { organizationId: id(1), employerId: id(2), officeId: id(3) };
const pin = (n: number, account: number | null = null) => ({
  employer:n+100, staff:n+101, employment:n+102, payroll:n+103, assignment:n+104, account, accountAuthority:account===null?null:account+1,
  incident:null, binding:n,
});
const holder = (n: number, person = n) => ({
  actorId: id(n), personId: id(person), identityVersion: n, canonical: pin(n,n+105),
  active: true, officeMembership: true, ...site,
});
const root = holder(8);
const delegate = holder(9);
const actor = holder(10);
const target: AttendancePrivilegeScope = {
  ...site, period, kind: 'worker', groupId: null, staffId: id(11), personId: id(12),
  employmentContractId: id(13), payrollContractId: id(14), assignmentId: id(15),
};
const designation: EmployerDesignation = {
  ...site, id: id(16), version: 7, active: true, holder: root, validity: period, employerDecisionId: id(17),
};
const delegation: PrivilegeDelegation = {
  id: id(18), version: 11, active: true, manager: delegate, validity: period, delegationDecisionId: id(19),
  sourceDesignationId: designation.id, sourceDesignationVersion: designation.version,
  scope: target, operation: 'attendance-approve', relation: 'other',
};
const direct: AttendanceUseGrant = {
  id: id(20), version: 12, active: true, validity: period,
  grantee: actor, scope: target, operation: 'attendance-approve', relation: 'other',
  issuedByPersonId: root.personId, issuedAtJst: '2026-12-21', issuanceDecisionId: id(21),
  basis: { kind: 'direct', id: designation.id, version: designation.version },
};
const delegated: AttendanceUseGrant = {
  ...direct, issuedByPersonId: delegate.personId, basis: { kind: 'delegated', id: delegation.id, version: delegation.version },
};
const baseline: AttendancePrivilegeUseInput = {
  phase: 'admit', operation: direct.operation, channel: 'web', origin: 'direct-human', runtimePermitted: true,
  nowJstDate: date, nowEpochSeconds: 1_800_000_000,
  mode: 'formal', modeVersion: 90, resultVersion: 91,
  actor, target: { scope: target, identityVersion: 92, canonical: pin(92), authoritativePeriod: period }, grant: direct,
  basis: { designation }, separationPermits: true,
};
const unavailable = { status: 'unavailable' };
function allowed(input: AttendancePrivilegeUseInput, prior?: AttendancePrivilegeReceipt): AttendancePrivilegeReceipt {
  const decision = evaluateAttendancePrivilegeUse(input, prior);
  if (decision.status !== 'allowed') throw new Error('expected a synthetic allowed decision');
  return decision.receipt;
}

describe('#510 scoped single-row authorization', () => {
  it('admits one exact, current, independently designated grant', () => {
    const access = allowed(baseline);
    expect(access).toMatchObject({ phase: 'admit', basis: { kind: 'direct', designationVersion: 7 }, grantId: direct.id, scope: target });
    expect(access.scope).not.toBe(target);
  });

  it.each([{ officeId: id(111) }, { organizationId: id(112) }, { employerId: id(113) }, { groupId: id(114) },
    { staffId: id(115) }, { assignmentId: id(116) }, { personId: id(117) },
    { employmentContractId: id(118) }, { payrollContractId: id(119) }, { payrollContractId: null },
    { period: { from: '2026-12-01', until: '2027-01-02' } },
  ])('denies one changed component in the scope: %j', patch => {
    expect(evaluateAttendancePrivilegeUse({ ...baseline, target: { ...baseline.target, scope: { ...target, ...patch } } })).toEqual(unavailable);
  });

  it('does not combine an exact independent grant in another scope with a capability or V1 control', () => {
    expect(evaluateAttendancePrivilegeUse({ ...baseline, grant: { ...direct, operation: 'attendance-finalize' } })).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...baseline, basis: {} })).toEqual(unavailable);
    const leakedRole = { ...baseline, role: 'owner', FULL_PERMISSIONS: true, runtimePermitted: false };
    expect(evaluateAttendancePrivilegeUse(leakedRole)).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...baseline, actor: { ...actor, officeId: id(99) } })).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...baseline, target: { ...baseline.target, authoritativePeriod: { ...period, from: '2026-12-03' } } })).toEqual(unavailable);
  });

  it.each(['off', 'comparison', 'normal-stop', 'emergency-stop'] as const)('holds approval in %s', mode => {
    expect(evaluateAttendancePrivilegeUse({ ...baseline, mode })).toEqual(unavailable);
  });

  it('suspends a pending attempt after incident/receipt/mode/role editions, and never writes', async () => {
    const admit = allowed(baseline);
    const execute = allowed({ ...baseline, phase: 'execute' }, admit);
    const write = vi.fn();
    const fresh = { ...baseline, phase: 'commit' as const, target: { ...baseline.target, identityVersion: 93 } };
    const result = await commitWithAttendancePrivilege(execute, {
      withLockedCommit: f => f({ readFreshForCommit: async () => fresh, writeFinalAndAppendAudit: write }),
    });
    expect(result).toEqual(unavailable);
    expect(write).not.toHaveBeenCalled();
    for (const changed of [{ modeVersion: 89 }, { resultVersion: 0 }, { grant: { ...direct, version: direct.version + 1 } },
      { basis: { designation: { ...designation, active: false } } }, { separationPermits: false }]) {
      expect(evaluateAttendancePrivilegeUse({ ...baseline, ...changed, phase: 'execute' }, admit)).toEqual(unavailable);
    }
  });

  it('only calls the synthetic final writer after a fresh exact check within the callback', async () => {
    const execute = allowed({ ...baseline, phase: 'execute' }, allowed(baseline));
    const write = vi.fn(async () => 'synthetic');
    await expect(commitWithAttendancePrivilege(execute, {
      withLockedCommit: f => f({ readFreshForCommit: async () => ({ ...baseline, phase: 'commit' }), writeFinalAndAppendAudit: write }),
    })).resolves.toEqual({ status: 'committed', value: 'synthetic' });
    expect(write).toHaveBeenCalledOnce();
  });

  it('refuses jobs, actor substitutions and same-person alternate accounts unless separately pre-authorized', () => {
    expect(evaluateAttendancePrivilegeUse({ ...baseline, channel: 'job', origin: 'service-job' })).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...baseline, channel: 'mcp' })).toEqual(unavailable);
    const self = { ...actor, personId: target.personId };
    const samePerson = { ...baseline, actor: self, grant: { ...direct, grantee: self, relation: 'own' as const } };
    expect(evaluateAttendancePrivilegeUse(samePerson)).toEqual(unavailable);
    const proof = {
      id: id(59), version: 101, active: true, priorDecisionId: id(61), designatedApproverPersonId: root.personId,
      designationId: designation.id, designationVersion: designation.version, currentDesignation: designation,
      workerPersonId: self.personId, operation: 'attendance-approve' as const, scope: target, validity: period,
      recordedEpochSeconds: baseline.nowEpochSeconds - 1, reason: 'synthetic prior decision',
    };
    expect(allowed({ ...samePerson, selfException: proof }).selfExceptionVersion).toBe(101);
    expect(evaluateAttendancePrivilegeUse({ ...samePerson, selfException: { ...proof, designatedApproverPersonId: self.personId } })).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...samePerson, selfException: { ...proof, recordedEpochSeconds: baseline.nowEpochSeconds } })).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...samePerson, selfException: { ...proof, operation: 'attendance-finalize' } })).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...samePerson, selfException: { ...proof,
      currentDesignation: { ...designation, active:false } } })).toEqual(unavailable);
  });
});

describe('#510 lifecycle', () => {
  const targetGrant = { grantee: actor, scope: target, operation: direct.operation, relation: direct.relation, validity: period };
  const issue = { actor: delegate, designation, delegation, target: targetGrant, dateJst: date, channel: 'web', initiatedBy: 'direct-human', reason: 'fixture' } as const;

  it('permits only an exact operation/relation/scope inside one live delegation', () => {
    expect(canIssueAttendanceUseGrant(issue)).toBe(true);
    expect(canIssueAttendanceUseGrant({ ...issue, target: { ...targetGrant, scope: { ...target, groupId: id(29) } } })).toBe(false);
    expect(canIssueAttendanceUseGrant({ ...issue, target: { ...targetGrant, operation: 'payroll-finalize' } })).toBe(false);
    expect(canIssueAttendanceUseGrant({ ...issue, target: { ...targetGrant, validity: { ...period, until: '2027-01-02' } } })).toBe(false);
    expect(canCreateAttendanceDelegation(issue)).toBe(false);
    expect(canCreateAttendanceDelegation({ ...issue, actor: root })).toBe(true);
  });

  it('denies direct and delegated expansion of the same person even via alternate accounts', () => {
    const toDelegateAlternate = { ...targetGrant, grantee: holder(40, 9) };
    const toIssuerAlternate = { ...targetGrant, grantee: holder(41, 8) };
    expect(canIssueAttendanceUseGrant({ ...issue, target: toDelegateAlternate })).toBe(false);
    expect(canIssueAttendanceUseGrant({ ...issue, target: toIssuerAlternate })).toBe(false);
    expect(canIssueAttendanceUseGrant({ ...issue, actor: root, delegation: undefined, target: toIssuerAlternate })).toBe(false);
  });

  it('halts existing grants on revocation until exact independent employer ratification, but does not permit issuance', () => {
    expect(revalidateAttendanceUseGrant(delegated, { designation, delegation }, date)?.kind).toBe('delegated');
    const revoked = { ...delegation, version: 111, active: false, manager: { ...delegate, active: false } };
    expect(canIssueAttendanceUseGrant({ ...issue, delegation: revoked })).toBe(false);
    expect(revalidateAttendanceUseGrant(delegated, { designation, delegation: revoked }, date)).toBeNull();
    const evidence: EmployerRatification = {
      id: id(66), version: 67, active: true, validity: period, grantId: delegated.id, grantVersion: delegated.version,
      delegationId: delegation.id, priorDelegationVersion: delegation.version, operation: delegated.operation,
      relation: delegated.relation, scope: target, decisionId: id(68), designationId: designation.id,
      designationVersion: designation.version, decisionDateJst: date,
    };
    const ratification = { evidence, designation };
    expect(revalidateAttendanceUseGrant(delegated, { designation, delegation: revoked, ratification }, date)).toMatchObject({ kind: 'ratified' });
    expect(revalidateAttendanceUseGrant(delegated, { designation, delegation: revoked, ratification: { ...ratification,
      evidence: { ...evidence, grantVersion: 22 } } }, date)).toBeNull();
  });

  it('requires distinct verified employer appointment for initial, change and recovery; gives no use grant', () => {
    const command: DesignationAppointment = {
      ...site, successor: delegate, approver: root, action: 'initial', reason: 'fixture', dateJst: date,
      inventory: { complete: true, neverDesignated: true, activeCount: 0, version: 22 },
      employerDecision: { id: id(32), current: true, action: 'initial', approverPersonId: root.personId,
        successorPersonId: delegate.personId, scope: site, inventoryVersion: 22 },
    };
    expect(canAppointAttendanceResponsible(command)).toBe(true);
    expect(canAppointAttendanceResponsible({ ...command, successor: holder(80, 8) })).toBe(false);
    const recovery: DesignationAppointment = { ...command, action: 'recovery',
      inventory: { ...command.inventory, neverDesignated: false },
      employerDecision: { ...command.employerDecision, action: 'recovery' },
    };
    expect(canAppointAttendanceResponsible(recovery)).toBe(true);
    expect(canAppointAttendanceResponsible({ ...recovery, inventory: { ...recovery.inventory, activeCount: 1 } })).toBe(false);
    const replace: DesignationAppointment = { ...command, action: 'replace', priorDesignation: designation,
      inventory: { ...command.inventory, neverDesignated: false, activeCount: 1 },
      employerDecision: { ...command.employerDecision, action: 'replace' },
    };
    expect(canAppointAttendanceResponsible(replace)).toBe(true);
    expect(evaluateAttendancePrivilegeUse({ ...baseline, actor: delegate })).toEqual(unavailable);
  });
});

describe('#510 disclosure and controlled channels', () => {
  const compensationInput: AttendancePrivilegeUseInput = { ...baseline,
    operation:'payroll-simulate', grant:{ ...direct,operation:'payroll-simulate' },
  };
  const disclosure: AttendancePrivilegeUseInput = { ...baseline, operation:'payroll-view-simulation',
    grant:{ ...direct, id:id(99),operation:'payroll-view-simulation' },
    simulation:{ internalGrantId:compensationInput.grant.id,internalGrantVersion:direct.version, currentGrant:compensationInput.grant,
      currentGrantBasis:{ designation }, actorId:actor.actorId, actorIdentityVersion:actor.identityVersion, scope:target,
      resultVersion:baseline.resultVersion, inputMode:'fixed-comparison',approvedSelection:'individual-exact',
      usesUnauthorisedEvidence:false,adjustableParameters:false },
  };
  it('separates calculation, fresh independent result disclosure, and anti-inference', () => {
    expect(allowed(compensationInput).boundary).toBe('internal-calculation');
    expect(evaluateAttendancePrivilegeUse({ ...disclosure, grant:compensationInput.grant })).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...disclosure, simulation:undefined })).toEqual(unavailable);
    expect(allowed(disclosure).boundary).toBe('employee-view');
    const prior=allowed(disclosure);
    expect(evaluateAttendancePrivilegeUse({ ...disclosure, phase:'execute', simulation:{...disclosure.simulation!,
      currentGrant:{ ...compensationInput.grant,active:false } } },prior)).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...disclosure, simulation:{...disclosure.simulation!,
      adjustableParameters:true as unknown as false} })).toEqual(unavailable);
  });
  it('never returns a generated file through the old permission after revocation or approval/template replacement', () => {
    const item:AttendancePrivilegeUseInput = { ...baseline,operation:'payroll-retrieve-output',
      grant:{...direct,operation:'payroll-retrieve-output'},
      artifact:{ scope:target,formalApprovalVersion:95,resultVersion:baseline.resultVersion,templateVersion:96,artifactVersion:97,current:true } };
    const exec=allowed({ ...item, phase:'execute'},allowed(item));
    expect(allowed({ ...item,phase:'retrieve' },exec).boundary).toBe('formal-preflight');
    expect(evaluateAttendancePrivilegeUse({ ...item,phase:'retrieve',grant:{ ...item.grant,active:false } },exec)).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...item,phase:'retrieve',artifact:{ ...item.artifact!,formalApprovalVersion:99 } },exec)).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...item,phase:'retrieve',artifact:{ ...item.artifact!,templateVersion:101 } },exec)).toEqual(unavailable);
  });
  it('requires separately scoped, current non-personal office consent for MCP, never dummy worker scope', () => {
    const scope = { ...site,period,kind:'office-settings' } as const;
    const input:AttendancePrivilegeUseInput={ ...baseline,channel:'mcp',operation:'read-office-settings',
      target:{ scope,identityVersion:92,canonical:{ employer:150,staff:null,employment:null,payroll:null,
        assignment:null,account:null,accountAuthority:null,incident:null,binding:95 },authoritativePeriod:period },
      grant:{ ...direct,scope,operation:'read-office-settings',relation:'office' },
    };
    expect(evaluateAttendancePrivilegeUse(input)).toEqual(unavailable);
    const permit = { active:true, actorId:actor.actorId, actorIdentityVersion:actor.identityVersion, operation:'read-office-settings' as const,
      scope,consentVersion:101,connectionVersion:102 };
    const prior=allowed({ ...input,mcpPermit:permit });
    expect(prior.boundary).toBe('static-settings');
    expect(evaluateAttendancePrivilegeUse({ ...input,phase:'execute',mcpPermit:{...permit,consentVersion:103} },prior)).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...input,mcpPermit:{...permit,scope:target} })).toEqual(unavailable);
  });

  it('holds a stale canonical component even if a publisher accidentally reused its envelope version', () => {
    const prior=allowed(baseline);
    const changed={...baseline.target,canonical:{...baseline.target.canonical,employment:125}};
    const malformed={...baseline.actor,canonical:{...baseline.actor.canonical,accountAuthority:0}};
    expect(evaluateAttendancePrivilegeUse({ ...baseline,actor:malformed,grant:{...direct,grantee:malformed} })).toEqual(unavailable);
    const independentCounter={...baseline.actor,canonical:{...baseline.actor.canonical,accountAuthority:1}};
    expect(allowed({ ...baseline,actor:independentCounter,grant:{...direct,grantee:independentCounter} }).actorCanonical.accountAuthority).toBe(1);
    const rebound={...baseline.actor,canonical:{...baseline.actor.canonical,accountAuthority:150}};
    expect(evaluateAttendancePrivilegeUse({ ...baseline,phase:'execute',actor:rebound,
      grant:{...direct,grantee:rebound} },prior)).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...baseline,phase:'execute',nowJstDate:'2026-12-23' },prior)).toEqual(unavailable);
    expect(evaluateAttendancePrivilegeUse({ ...baseline,phase:'execute',target:changed },prior)).toEqual(unavailable);
  });
});
