import type { AttendanceUseGrant, EmployerDesignation } from '../../privileged-delegation/privilegeLifecycle';
import type { AttendancePrivilegeActor, AttendancePrivilegeScope } from '../../privileged-delegation/privilegeScope';
import type { FixedPayrollTrialKind, FixedPayrollTrialReaders } from '../runAuthorizedFixedPayrollTrial';

type Authority = NonNullable<Awaited<ReturnType<FixedPayrollTrialReaders['readCurrentAuthority']>>>;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const site = { organizationId: id(1), employerId: id(2), officeId: id(3) };
const period = { from: '2026-12-01', until: '2027-01-01' };
const worker = { ...site, period, kind: 'worker', groupId: id(4), staffId: id(5), personId: id(6),
  employmentContractId: id(7), payrollContractId: id(8), assignmentId: id(9) } as const satisfies AttendancePrivilegeScope;
const targetCanonical = { employer: 21, staff: 22, employment: 23, payroll: 24, assignment: 25, account: null,
  accountAuthority: null, incident: null, binding: 30 };
const actor = (n: number): AttendancePrivilegeActor => ({ ...site, actorId: id(n), personId: id(n + 1), identityVersion: n,
  // Different positive version domains: the authority epoch may be lower than the issued link version.
  canonical: { ...targetCanonical, account: n, accountAuthority: 1, binding: n }, active: true, officeMembership: true });
const reviewer = actor(51);
const holder = actor(60);
const session = { id: reviewer.actorId, sessionId: id(70) };
const designation: EmployerDesignation = { ...site, id: id(80), version: 81, active: true, holder, validity: period, employerDecisionId: id(82) };
const basis = { designation };
const calculationGrant: AttendanceUseGrant = {
  id: id(91), version: 92, active: true, validity: period, grantee: reviewer, scope: worker,
  operation: 'payroll-simulate', relation: 'other', issuedByPersonId: holder.personId, issuedAtJst: '2026-12-15',
  issuanceDecisionId: id(93), basis: { kind: 'direct', id: designation.id, version: designation.version },
};
const disclosureGrant: AttendanceUseGrant = { ...calculationGrant, id: id(94), version: 95,
  issuanceDecisionId: id(96), operation: 'payroll-view-simulation' };
const target = { scope: worker, identityVersion: 101, canonical: targetCanonical, authoritativePeriod: period };
const use = { mode: 'comparison', modeVersion: 102, resultVersion: 103, actor: reviewer, target, basis } as const;
const proof = { internalGrantId: calculationGrant.id, internalGrantVersion: calculationGrant.version,
  currentGrant: calculationGrant, currentGrantBasis: basis, actorId: reviewer.actorId, actorIdentityVersion: reviewer.identityVersion,
  scope: worker, resultVersion: use.resultVersion, inputMode: 'fixed-comparison', approvedSelection: 'individual-exact',
  usesUnauthorisedEvidence: false, adjustableParameters: false } as const;
const selected = { scope: worker, scenarioId: id(110) };

/** Tests only: does not issue an actual grant or identify a real person. */
export function makeFictionalPayrollTrial<Values>(trialKind: FixedPayrollTrialKind, values: Values) {
  const pin = { scenarioId: selected.scenarioId, scenarioVersion: 111, approvalVersion: 112, trialKind } as const;
  const subjectAccountActorId = id(120);
  const stamp = (stampId: string, version: number) => ({ id: stampId, version, ...period, registeredAt: '2026-11-21T03:00:00Z', approvedAt: '2026-11-21T03:01:00Z' });
  const identity = { scope: { organizationId: worker.organizationId, employerId: worker.employerId, staffId: worker.staffId,
    employmentContractId: worker.employmentContractId, payrollContractId: worker.payrollContractId, assignmentId: worker.assignmentId,
    date: period.from }, authorizationDate: '2026-12-22', personId: worker.personId, actorId: subjectAccountActorId, actorAuthorityVersion: 1,
  incidentVersion: null, legacyStaffId: id(121), employer: stamp(worker.employerId, targetCanonical.employer),
  staff: stamp(worker.staffId, targetCanonical.staff), employment: stamp(worker.employmentContractId, targetCanonical.employment),
  payroll: stamp(worker.payrollContractId, targetCanonical.payroll), assignment: stamp(worker.assignmentId, targetCanonical.assignment),
  account: stamp(id(122), 26) };
  const current: Authority = { browserSession: session, interactiveBrowser: true, subjectIdentity: identity, subjectAccountActorId,
    calculation: { ...use, grant: calculationGrant }, disclosure: { ...use, grant: disclosureGrant, simulation: proof }, scenario: pin };

  const fixed = { kind: 'approved-fixed-synthetic-payroll', ...pin, scope: worker, adjustableParameters: false,
    usesActualWagesOrHours: false, values };
  return { selected, pin, session, current, fixed, proof, worker, identity, target, targetCanonical,
    calculationGrant, disclosureGrant, id, period };
}
