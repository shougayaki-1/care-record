import {
  coversPrivilegeScope, isPrivilegeActiveAt, isPrivilegeActorFact, isPrivilegeJstDate, isPrivilegePeriod, isPrivilegeScope,
  privilegeId, privilegeVersion, samePrivilegeCanonicalPin, samePrivilegeOffice, samePrivilegeScope, type AttendancePrivilegeActor, type CanonicalPrivilegePin, type AttendancePrivilegeScope, type JstPeriod,
} from './privilegeScope';

export const privilegeOperations = [
  'read-office-settings', 'attendance-view-own', 'attendance-view-detail', 'attendance-request-own-correction',
  'attendance-approve', 'attendance-finalize', 'payroll-finalize', 'payroll-simulate',
  'payroll-view-simulation', 'payroll-export-formal', 'payroll-retrieve-output', 'recalculate',
] as const;
export type AttendancePrivilegeOperation = typeof privilegeOperations[number];
export type PrivilegeRelation = 'own' | 'other' | 'office';
export const privilegeChannels = ['web', 'api', 'mcp', 'job'] as const;
export type PrivilegeChannel = typeof privilegeChannels[number];

type EmployerContext = Readonly<{ organizationId: string; employerId: string }>;
type Holder = Readonly<{ actorId: string; personId: string; identityVersion: number; canonical: CanonicalPrivilegePin }>;
type Current = Readonly<{ version:number; active:boolean; validity:JstPeriod }>;

export type EmployerDesignation = Current & EmployerContext & Readonly<{
  id: string;
  holder: AttendancePrivilegeActor;
  employerDecisionId: string;
}>;

export type PrivilegeDelegation = Current & Readonly<{
  id: string;
  manager: AttendancePrivilegeActor;
  sourceDesignationId: string;
  sourceDesignationVersion: number;
  scope: AttendancePrivilegeScope;
  operation: AttendancePrivilegeOperation;
  relation: PrivilegeRelation;
  delegationDecisionId: string;
}>;

export type AttendanceUseGrant = Current & Readonly<{
  id: string;
  grantee: Holder;
  scope: AttendancePrivilegeScope;
  operation: AttendancePrivilegeOperation;
  relation: PrivilegeRelation;
  issuedByPersonId: string;
  issuedAtJst: string;
  issuanceDecisionId: string;
  basis: Readonly<{ kind: 'direct' | 'delegated'; id: string; version: number }>;
}>;

export type EmployerRatification = Current & Readonly<{
  id: string;
  grantId: string;
  grantVersion: number;
  delegationId: string;
  priorDelegationVersion: number;
  scope: AttendancePrivilegeScope;
  operation: AttendancePrivilegeOperation;
  relation: PrivilegeRelation;
  decisionId: string;
  designationId: string;
  designationVersion: number;
  decisionDateJst: string;
}>;

export type GrantBasisFacts = Readonly<{
  designation?: EmployerDesignation;
  delegation?: PrivilegeDelegation;
  /** Loaded with the independent designation used for this exact ratification. */
  ratification?: Readonly<{ evidence: EmployerRatification; designation: EmployerDesignation }>;
}>;

export type CurrentBasis = Readonly<{
  kind: 'direct' | 'delegated' | 'ratified';
  designationVersion: number;
  delegationVersion: number | null;
  ratificationVersion: number | null;
}>;

export function validUseKind(scope: AttendancePrivilegeScope, operation: AttendancePrivilegeOperation, relation: PrivilegeRelation) {
  if (!isPrivilegeScope(scope) || !privilegeOperations.includes(operation)) return false;
  if (scope.kind === 'office-settings') return operation === 'read-office-settings' && relation === 'office';
  if (relation !== 'own' && relation !== 'other') return false;
  if (operation === 'read-office-settings') return false;
  if (operation === 'attendance-view-own' || operation === 'attendance-request-own-correction') return relation === 'own';
  if (operation === 'attendance-view-detail') return relation === 'other';
  if (operation.startsWith('payroll-') && scope.payrollContractId === null) return false;
  return true;
}

export function samePrivilegeHolder(a: Holder | undefined, b: Holder | undefined) {
  return !!a && !!b && privilegeId(a.actorId) && privilegeId(a.personId) && privilegeVersion(a.identityVersion)
    && a.actorId === b.actorId && a.personId === b.personId && a.identityVersion === b.identityVersion
    && samePrivilegeCanonicalPin(a.canonical,b.canonical);
}

function withinEmployer(a: EmployerContext, b: EmployerContext) {
  return privilegeId(a.organizationId) && privilegeId(a.employerId) && a.organizationId === b.organizationId && a.employerId === b.employerId;
}

function validCurrent(value: Current, onDate: string) {
  return value.active === true && privilegeVersion(value.version) && isPrivilegeActiveAt(value.validity, onDate);
}

function knownDesignation(value: EmployerDesignation | undefined, site: EmployerContext, date: string): value is EmployerDesignation {
  return !!value && privilegeId(value.id) && privilegeId(value.employerDecisionId)
    && isPrivilegeActorFact(value.holder) && withinEmployer(value.holder, site) && withinEmployer(value, site) && validCurrent(value, date);
}

function validGrant(grant: AttendanceUseGrant, date: string) {
  return privilegeId(grant.id) && samePrivilegeHolder(grant.grantee, grant.grantee)
    && privilegeId(grant.issuanceDecisionId) && privilegeId(grant.issuedByPersonId)
    && privilegeId(grant.basis?.id) && privilegeVersion(grant.basis?.version)
    && isPrivilegeJstDate(grant.issuedAtJst) && grant.issuedAtJst <= date && validCurrent(grant, date)
    && validUseKind(grant.scope, grant.operation, grant.relation)
    && grant.issuedByPersonId !== grant.grantee.personId;
}

/**
 * Re-evaluate employer authority for an existing grant. Missing authority or
 * uncertain lineage is not retained. A current employer may ratify only that
 * exact historical delegation/grant/scope, never issue through an expired delegate.
 */
export function revalidateAttendanceUseGrant(grant: AttendanceUseGrant, facts: GrantBasisFacts, date: string): CurrentBasis | null {
  if (!validGrant(grant, date)) return null;
  const d = facts.designation;
  if (grant.basis.kind === 'direct') {
    if (!knownDesignation(d, grant.scope, date) || d.id !== grant.basis.id || d.version !== grant.basis.version
      || d.holder.personId !== grant.issuedByPersonId) return null;
    return { kind: 'direct', designationVersion: d.version, delegationVersion: null, ratificationVersion: null };
  }
  if (grant.basis.kind !== 'delegated') return null;
  const delegated = facts.delegation;
  if (!delegated || delegated.id !== grant.basis.id || !privilegeVersion(delegated.version)
    || !privilegeId(delegated.delegationDecisionId) || !samePrivilegeHolder(delegated.manager, delegated.manager)
    || grant.issuedByPersonId !== delegated.manager.personId || delegated.operation !== grant.operation
    || delegated.relation !== grant.relation || !coversPrivilegeScope(delegated.scope, grant.scope)) return null;
  if (delegated.version === grant.basis.version && validCurrent(delegated, date) && isPrivilegeActorFact(delegated.manager)
    && samePrivilegeOffice(delegated.manager, grant.scope) && knownDesignation(d, grant.scope, date) && delegated.sourceDesignationId === d.id
    && delegated.sourceDesignationVersion === d.version && d.holder.personId !== grant.grantee.personId
    && d.holder.personId !== delegated.manager.personId) {
    return { kind: 'delegated', designationVersion: d.version, delegationVersion: delegated.version, ratificationVersion: null };
  }
  const r = facts.ratification?.evidence;
  const currentEmployer = facts.ratification?.designation;
  if (!r || !knownDesignation(currentEmployer, grant.scope, date)
    || !validCurrent(r, date) || !privilegeId(r.id) || !privilegeId(r.decisionId)
    || r.designationId !== currentEmployer.id || r.designationVersion !== currentEmployer.version
    || currentEmployer.holder.personId === grant.grantee.personId || currentEmployer.holder.personId === delegated.manager.personId
    || r.grantId !== grant.id || r.grantVersion !== grant.version || r.delegationId !== delegated.id
    || r.priorDelegationVersion !== grant.basis.version || r.operation !== grant.operation || r.relation !== grant.relation
    || !samePrivilegeScope(r.scope, grant.scope) || !isPrivilegeJstDate(r.decisionDateJst)
    || r.decisionDateJst < grant.issuedAtJst || r.decisionDateJst > date) return null;
  return {
    kind: 'ratified', designationVersion: currentEmployer.version, delegationVersion: delegated.version,
    ratificationVersion: r.version,
  };
}

type IssuanceTarget = Readonly<{
  grantee: AttendancePrivilegeActor;
  scope: AttendancePrivilegeScope;
  operation: AttendancePrivilegeOperation;
  relation: PrivilegeRelation;
  validity: JstPeriod;
}>;
type Issuance = Readonly<{
  /** Resolved fresh using the session; automation and actor substitutions are not allowed. */
  actor: AttendancePrivilegeActor;
  designation: EmployerDesignation;
  delegation?: PrivilegeDelegation;
  target: IssuanceTarget;
  dateJst: string;
  channel: 'web' | 'api';
  initiatedBy: 'direct-human';
  reason: string;
}>;

export function hasPrivilegeAuditReason(reason: unknown): reason is string {
  return typeof reason === 'string' && reason === reason.trim() && reason.length > 0 && reason.length <= 500;
}

export function canIssueAttendanceUseGrant(command: Issuance): boolean {
  const { actor, designation, delegation, target, dateJst } = command;
  if (!isPrivilegeActorFact(actor) || !isPrivilegeActorFact(target?.grantee) || actor.personId === target.grantee.personId
    || actor.actorId === target.grantee.actorId || designation?.holder?.personId === target.grantee.personId
    || !samePrivilegeOffice(actor, target.scope) || !samePrivilegeOffice(target.grantee, target.scope)
    || !knownDesignation(designation, target.scope, dateJst) || command.initiatedBy !== 'direct-human'
    || (command.channel !== 'web' && command.channel !== 'api') || !hasPrivilegeAuditReason(command.reason)
    || !isPrivilegePeriod(target.validity) || !coversValidity(designation.validity, target.validity)
    || !validUseKind(target.scope, target.operation, target.relation)) return false;
  if (!delegation) return samePrivilegeHolder(actor, designation.holder);
  return validCurrent(delegation, dateJst) && privilegeId(delegation.id) && privilegeId(delegation.delegationDecisionId)
    && samePrivilegeHolder(actor, delegation.manager) && actor.personId !== designation.holder.personId
    && delegation.sourceDesignationId === designation.id && delegation.sourceDesignationVersion === designation.version
    && coversPrivilegeScope(delegation.scope, target.scope) && delegation.operation === target.operation
    && delegation.relation === target.relation && coversValidity(delegation.validity, target.validity);
}

function coversValidity(outer: JstPeriod, inner: JstPeriod) {
  return isPrivilegePeriod(outer) && isPrivilegePeriod(inner) && outer.from <= inner.from && inner.until <= outer.until;
}

export function canCreateAttendanceDelegation(command: Omit<Issuance, 'delegation'>): boolean {
  // Delegates cannot delegate again; designation is an independent management credential.
  return canIssueAttendanceUseGrant({ ...command, delegation: undefined });
}

export type DesignationAppointment = EmployerContext & Readonly<{
  dateJst: string;
  successor: AttendancePrivilegeActor;
  approver: AttendancePrivilegeActor;
  action: 'initial' | 'replace' | 'recovery';
  priorDesignation?: EmployerDesignation;
  /** Strict current employer-level inventory, read under the mutation lock. */
  inventory: Readonly<{ complete: boolean; neverDesignated: boolean; activeCount: number; version: number }>;
  employerDecision: Readonly<{
    id: string; current: boolean; approverPersonId: string; scope: EmployerContext;
    action: 'initial' | 'replace' | 'recovery'; successorPersonId: string; inventoryVersion: number;
  }>;
  reason: string;
}>;

export function canAppointAttendanceResponsible(command: DesignationAppointment): boolean {
  const { approver: actor, successor, reason, inventory, employerDecision: proof, priorDesignation: prior } = command;
  if (!isPrivilegeActorFact(actor) || !isPrivilegeActorFact(successor) || actor.personId === successor.personId || actor.actorId === successor.actorId
    || !withinEmployer(actor, command) || !withinEmployer(successor, command) || !hasPrivilegeAuditReason(reason) || !isPrivilegeJstDate(command.dateJst) || inventory?.complete !== true
    || !Number.isSafeInteger(inventory.activeCount) || inventory.activeCount < 0 || !privilegeVersion(inventory.version)
    || proof?.current !== true || !privilegeId(proof.id) || !withinEmployer(proof.scope, command)
    || proof.approverPersonId !== actor.personId || proof.successorPersonId !== successor.personId
    || proof.inventoryVersion !== inventory.version || proof.action !== command.action) return false;
  if (command.action === 'initial') return inventory.neverDesignated === true && inventory.activeCount === 0 && !prior;
  if (command.action === 'recovery') return inventory.neverDesignated === false && inventory.activeCount === 0 && !prior;
  return command.action === 'replace' && inventory.neverDesignated === false && inventory.activeCount > 0
    && knownDesignation(prior, command, command.dateJst) && prior.holder.personId !== successor.personId;
}
