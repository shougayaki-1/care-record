import {
  evaluateAttendanceAccess, type AttendanceCapability, type AttendanceFeatureMode, type AttendanceReadProjection,
} from '../access/accessPolicy';
import {
  coversPrivilegeScope, containsPrivilegePeriod, isPrivilegeActiveAt, isPrivilegeActorFact, isPrivilegeScope,
  isPrivilegeCanonicalPin, privilegeId, privilegeVersion, samePrivilegeCanonicalPin, samePrivilegeOffice, samePrivilegeScope, snapshotPrivilegeScope,
  type AttendancePrivilegeActor, type AttendancePrivilegeScope, type AttendancePrivilegeTarget, type CanonicalPrivilegePin, type JstPeriod,
} from './privilegeScope';
import {
  hasPrivilegeAuditReason, privilegeChannels, privilegeOperations, revalidateAttendanceUseGrant, samePrivilegeHolder, validUseKind,
  type AttendancePrivilegeOperation, type AttendanceUseGrant, type CurrentBasis, type EmployerDesignation, type GrantBasisFacts,
  type PrivilegeChannel, type PrivilegeRelation,
} from './privilegeLifecycle';

export type AttendancePrivilegePhase = 'admit' | 'execute' | 'commit' | 'retrieve';

const commonGateCapability: Readonly<Record<AttendancePrivilegeOperation, AttendanceCapability>> = {
  'read-office-settings': 'configure',
  'attendance-view-own': 'view-own',
  'attendance-view-detail': 'view-detail',
  'attendance-request-own-correction': 'request-own-correction',
  'attendance-approve': 'approve',
  'attendance-finalize': 'finalize',
  'payroll-finalize': 'finalize',
  'payroll-simulate': 'simulate',
  'payroll-view-simulation': 'simulate',
  'payroll-export-formal': 'export-formal',
  'payroll-retrieve-output': 'export-formal',
  recalculate: 'recalculate',
};

type ApprovalOperation = Extract<AttendancePrivilegeOperation, 'attendance-approve' | 'attendance-finalize' | 'payroll-finalize'>;
type ArtifactOperation = Extract<AttendancePrivilegeOperation, 'payroll-export-formal' | 'payroll-retrieve-output'>;

type SelfApprovalException = Readonly<{
  id: string;
  version: number;
  active: boolean;
  priorDecisionId: string;
  designatedApproverPersonId: string;
  designationId: string;
  designationVersion: number;
  currentDesignation: EmployerDesignation;
  workerPersonId: string;
  operation: ApprovalOperation;
  scope: AttendancePrivilegeScope;
  validity: JstPeriod;
  recordedEpochSeconds: number;
  reason: string;
}>;

type McpPermit = Readonly<{
  active: boolean;
  actorId: string;
  actorIdentityVersion: number;
  operation: 'read-office-settings';
  scope: AttendancePrivilegeScope;
  consentVersion: number;
  connectionVersion: number;
}>;

type SimulationEvidence = Readonly<{
  internalGrantId: string;
  internalGrantVersion: number;
  currentGrant: AttendanceUseGrant;
  currentGrantBasis: GrantBasisFacts;
  actorId: string;
  actorIdentityVersion: number;
  scope: AttendancePrivilegeScope;
  resultVersion: number;
  inputMode: 'fixed-comparison';
  approvedSelection: 'individual-exact';
  usesUnauthorisedEvidence: false;
  adjustableParameters: false;
}>;

type ApprovedPayrollArtifact = Readonly<{
  scope: AttendancePrivilegeScope;
  formalApprovalVersion: number;
  resultVersion: number;
  templateVersion: number;
  artifactVersion: number;
  current: boolean;
}>;

export type AttendancePrivilegeUseInput = Readonly<{
  phase: AttendancePrivilegePhase;
  operation: AttendancePrivilegeOperation;
  channel: PrivilegeChannel;
  origin: 'direct-human' | 'service-job' | 'unknown';
  projection?: AttendanceReadProjection;
  nowJstDate: string;
  nowEpochSeconds: number;
  runtimePermitted: boolean;
  mode: AttendanceFeatureMode;
  modeVersion: number;
  resultVersion: number;
  actor: AttendancePrivilegeActor;
  target: AttendancePrivilegeTarget;
  grant: AttendanceUseGrant;
  basis: GrantBasisFacts;
  /** Role separation is independent of the grant and of a self exception. */
  separationPermits?: boolean;
  selfException?: SelfApprovalException;
  mcpPermit?: McpPermit;
  simulation?: SimulationEvidence;
  /** This never implies authority to return a file: recipient and final phase also matter. */
  artifact?: ApprovedPayrollArtifact;
}>;

/** Internal-only, never use an applicant-provided or serialized receipt as authority. */
export type AttendancePrivilegeReceipt = Readonly<{
  phase: AttendancePrivilegePhase;
  channel: PrivilegeChannel;
  origin: 'direct-human' | 'service-job';
  operation: AttendancePrivilegeOperation;
  relation: PrivilegeRelation;
  projection: AttendanceReadProjection | null;
  authorizationDate: string;
  actorId: string;
  actorPersonId: string;
  actorIdentityVersion: number;
  targetIdentityVersion: number;
  actorCanonical: CanonicalPrivilegePin;
  targetCanonical: CanonicalPrivilegePin;
  scope: AttendancePrivilegeScope;
  modeVersion: number;
  resultVersion: number;
  grantId: string;
  grantVersion: number;
  basis: CurrentBasis;
  mcpConsentVersion: number | null;
  mcpConnectionVersion: number | null;
  selfExceptionVersion: number | null;
  selfExceptionDesignationVersion: number | null;
  simulationGrantId: string | null;
  simulationGrantVersion: number | null;
  simulationBasis: CurrentBasis | null;
  formalApprovalVersion: number | null;
  templateVersion: number | null;
  artifactVersion: number | null;
  boundary: 'internal-calculation' | 'employee-view' | 'formal-preflight' | 'static-settings' | 'workflow';
}>;

export type AttendancePrivilegeUseDecision =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'allowed'; receipt: AttendancePrivilegeReceipt }>;

const unavailable: AttendancePrivilegeUseDecision = { status: 'unavailable' };
const approvalOps = new Set<AttendancePrivilegeOperation>(['attendance-approve', 'attendance-finalize', 'payroll-finalize']);
const artifactOps = new Set<AttendancePrivilegeOperation>(['payroll-export-formal', 'payroll-retrieve-output']);

function isApproval(operation: AttendancePrivilegeOperation): operation is ApprovalOperation {
  return approvalOps.has(operation);
}
function usesArtifact(operation: AttendancePrivilegeOperation): operation is ArtifactOperation {
  return artifactOps.has(operation);
}

function validException(input: AttendancePrivilegeUseInput, worker: string): input is AttendancePrivilegeUseInput & { selfException: SelfApprovalException } {
  const proof = input.selfException;
  const designation = proof?.currentDesignation;
  return isApproval(input.operation) && !!proof && proof.active === true && privilegeId(proof.id)
    && privilegeVersion(proof.version) && privilegeId(proof.priorDecisionId)
    && privilegeId(proof.designatedApproverPersonId) && proof.designatedApproverPersonId !== input.actor.personId
    && !!designation && designation.active === true && privilegeId(designation.id) && privilegeId(designation.employerDecisionId)
    && privilegeVersion(designation.version) && designation.id === proof.designationId && designation.version === proof.designationVersion
    && isPrivilegeActorFact(designation.holder) && designation.holder.personId === proof.designatedApproverPersonId
    && designation.organizationId === input.target.scope.organizationId && designation.employerId === input.target.scope.employerId
    && isPrivilegeActiveAt(designation.validity,input.nowJstDate)
    && proof.workerPersonId === worker && proof.operation === input.operation
    && coversPrivilegeScope(proof.scope, input.target.scope) && isPrivilegeActiveAt(proof.validity, input.nowJstDate)
    && Number.isSafeInteger(proof.recordedEpochSeconds) && proof.recordedEpochSeconds > 0
    && proof.recordedEpochSeconds < input.nowEpochSeconds && hasPrivilegeAuditReason(proof.reason);
}

function validMcpPermit(input: AttendancePrivilegeUseInput): input is AttendancePrivilegeUseInput & { mcpPermit: McpPermit } {
  const proof = input.mcpPermit;
  return !!proof && proof.active === true && input.operation === 'read-office-settings'
    && proof.operation === input.operation && proof.actorId === input.actor.actorId
    && proof.actorIdentityVersion === input.actor.identityVersion && samePrivilegeScope(proof.scope, input.target.scope)
    && privilegeVersion(proof.consentVersion) && privilegeVersion(proof.connectionVersion);
}

function validSimulation(input: AttendancePrivilegeUseInput): input is AttendancePrivilegeUseInput & { simulation: SimulationEvidence } {
  const proof = input.simulation;
  const current = proof?.currentGrant;
  return !!proof && proof.inputMode === 'fixed-comparison' && proof.approvedSelection === 'individual-exact'
    && proof.usesUnauthorisedEvidence === false && proof.adjustableParameters === false
    && privilegeId(proof.internalGrantId) && proof.internalGrantId !== input.grant.id
    && privilegeVersion(proof.internalGrantVersion) && !!current && current.operation === 'payroll-simulate'
    && current.id === proof.internalGrantId && current.version === proof.internalGrantVersion && current.relation === input.grant.relation
    && coversPrivilegeScope(current.scope, input.target.scope) && samePrivilegeHolder(input.actor, current.grantee)
    && !!proof.currentGrantBasis && revalidateAttendanceUseGrant(current, proof.currentGrantBasis, input.nowJstDate) !== null
    && proof.actorId === input.actor.actorId
    && proof.actorIdentityVersion === input.actor.identityVersion
    && proof.resultVersion === input.resultVersion && samePrivilegeScope(proof.scope, input.target.scope);
}

function validArtifact(input: AttendancePrivilegeUseInput): input is AttendancePrivilegeUseInput & { artifact: ApprovedPayrollArtifact } {
  const proof = input.artifact;
  return !!proof && proof.current === true && privilegeVersion(proof.formalApprovalVersion)
    && privilegeVersion(proof.templateVersion) && privilegeVersion(proof.artifactVersion)
    && proof.resultVersion === input.resultVersion && samePrivilegeScope(proof.scope, input.target.scope);
}

function previousStage(phase: AttendancePrivilegePhase, previous: AttendancePrivilegeReceipt | undefined): boolean {
  if (phase === 'admit') return previous === undefined;
  if (phase === 'execute') return previous?.phase === 'admit';
  if (phase === 'commit') return previous?.phase === 'execute';
  return phase === 'retrieve' && previous?.phase === 'execute';
}

function sameBasis(a: CurrentBasis | null | undefined, b: CurrentBasis | null): boolean {
  return a === null || b === null ? a === b
    : !!a && a.kind === b.kind && a.designationVersion === b.designationVersion
      && a.delegationVersion === b.delegationVersion && a.ratificationVersion === b.ratificationVersion;
}

export function sameAttendancePrivilegePin(a: AttendancePrivilegeReceipt, b: AttendancePrivilegeReceipt): boolean {
  return a.channel === b.channel && a.origin === b.origin && a.operation === b.operation && a.relation === b.relation
    && a.projection === b.projection && a.authorizationDate === b.authorizationDate && a.actorId === b.actorId && a.actorPersonId === b.actorPersonId
    && a.actorIdentityVersion === b.actorIdentityVersion && a.targetIdentityVersion === b.targetIdentityVersion
    && samePrivilegeCanonicalPin(a.actorCanonical,b.actorCanonical) && samePrivilegeCanonicalPin(a.targetCanonical,b.targetCanonical)
    && a.modeVersion === b.modeVersion && a.resultVersion === b.resultVersion && a.grantId === b.grantId
    && a.grantVersion === b.grantVersion && sameBasis(a.basis,b.basis) && a.mcpConsentVersion === b.mcpConsentVersion
    && a.mcpConnectionVersion === b.mcpConnectionVersion && a.selfExceptionVersion === b.selfExceptionVersion
    && a.selfExceptionDesignationVersion === b.selfExceptionDesignationVersion
    && a.simulationGrantId === b.simulationGrantId && a.simulationGrantVersion === b.simulationGrantVersion
    && sameBasis(a.simulationBasis,b.simulationBasis) && a.formalApprovalVersion === b.formalApprovalVersion
    && a.templateVersion === b.templateVersion && a.artifactVersion === b.artifactVersion
    && a.boundary === b.boundary && samePrivilegeScope(a.scope, b.scope);
}

/**
 * Trusted-snapshot policy. Never use this as the transaction or use a preserved
 * receipt to skip a fresh read. Unauthorized and unavailable look identical.
 */
export function evaluateAttendancePrivilegeUse(input: AttendancePrivilegeUseInput, previous?: AttendancePrivilegeReceipt): AttendancePrivilegeUseDecision {
  if (input.runtimePermitted !== true || !previousStage(input.phase, previous) || !privilegeChannels.includes(input.channel)
    || !privilegeOperations.includes(input.operation)
    || !privilegeVersion(input.modeVersion) || !privilegeVersion(input.resultVersion) || !privilegeVersion(input.nowEpochSeconds)
    || !isPrivilegeActorFact(input.actor) || !isPrivilegeScope(input.target?.scope)
    || !samePrivilegeOffice(input.actor, input.target.scope)
    || !privilegeVersion(input.target?.identityVersion)
    || !isPrivilegeCanonicalPin(input.target.canonical,input.target.scope.kind === 'worker')
    || (input.target.scope.kind === 'worker' && input.operation.startsWith('payroll-') && !privilegeVersion(input.target.canonical.payroll))
    || !containsPrivilegePeriod(input.target.authoritativePeriod, input.target.scope.period)) return unavailable;
  const { operation, channel, target: { scope }, grant } = input;
  const relationship: PrivilegeRelation = scope.kind === 'office-settings' ? 'office'
    : input.actor.personId === scope.personId ? 'own' : 'other';
  if (!grant || !validUseKind(scope, operation, relationship) || operation !== grant.operation || relationship !== grant.relation
    || !samePrivilegeHolder(input.actor, grant.grantee) || !coversPrivilegeScope(grant.scope, scope)) return unavailable;
  if (input.origin !== 'direct-human' && input.origin !== 'service-job') return unavailable;
  if (channel === 'job' ? input.origin !== 'service-job' || operation !== 'recalculate' : input.origin !== 'direct-human') return unavailable;
  if (input.phase === 'retrieve' && operation !== 'payroll-retrieve-output') return unavailable;
  if (operation === 'payroll-retrieve-output' && input.phase === 'commit') return unavailable;
  if (channel === 'mcp' && !validMcpPermit(input)) return unavailable;
  const simulation = operation === 'payroll-view-simulation' && validSimulation(input) ? input.simulation : undefined;
  const simulationBasis = simulation ? revalidateAttendanceUseGrant(simulation.currentGrant,simulation.currentGrantBasis,input.nowJstDate) : null;
  if (operation === 'payroll-view-simulation' && (!simulation || !simulationBasis)) return unavailable;
  if (usesArtifact(operation) && !validArtifact(input)) return unavailable;
  // A formal export/receipt must get separate authorization, and cannot be self-issued here.
  if (usesArtifact(operation) && relationship !== 'other') return unavailable;
  const selfException = isApproval(operation) && scope.kind === 'worker' && relationship === 'own'
    ? validException(input, scope.personId) ? input.selfException : undefined : undefined;
  if (isApproval(operation) && relationship === 'own' && !selfException) return unavailable;
  const basis = revalidateAttendanceUseGrant(grant, input.basis, input.nowJstDate);
  if (!basis) return unavailable;
  const common = evaluateAttendanceAccess({
    channel, capability: commonGateCapability[operation], mode: input.mode, projection: input.projection,
    stage: !previous ? { phase: 'admit' } : {
      phase: input.phase === 'execute' ? 'execute' : 'commit',
      expectedModeVersion: previous.modeVersion, expectedResultVersion: previous.resultVersion,
    },
    modeVersion: input.modeVersion, resultVersion: input.resultVersion,
    actor: { active: true, officeMembership: true, grants: [commonGateCapability[operation]] },
    target: { tenantMatches: true, sameOffice: true, isSelf: relationship === 'own' },
    separationPermits: input.separationPermits === true,
    selfApprovalPermits: selfException !== undefined,
    finalResultCurrent: usesArtifact(operation) && validArtifact(input),
    formalPayrollUseApproved: usesArtifact(operation) && validArtifact(input),
  });
  if (common.sharedGate !== 'passes') return unavailable;

  const receipt: AttendancePrivilegeReceipt = {
    phase: input.phase, channel, origin: input.origin, operation, relation: relationship, projection: input.projection ?? null,
    authorizationDate: input.nowJstDate, actorId: input.actor.actorId, actorPersonId: input.actor.personId, actorIdentityVersion: input.actor.identityVersion,
    targetIdentityVersion: input.target.identityVersion, actorCanonical: { ...input.actor.canonical }, targetCanonical: { ...input.target.canonical }, scope: snapshotPrivilegeScope(scope), modeVersion: input.modeVersion,
    resultVersion: input.resultVersion, basis, grantId: grant.id, grantVersion: grant.version,
    mcpConsentVersion: channel === 'mcp' && validMcpPermit(input) ? input.mcpPermit.consentVersion : null,
    mcpConnectionVersion: channel === 'mcp' && validMcpPermit(input) ? input.mcpPermit.connectionVersion : null,
    selfExceptionVersion: selfException?.version ?? null, selfExceptionDesignationVersion: selfException?.designationVersion ?? null,
    simulationGrantId: simulation?.internalGrantId ?? null, simulationGrantVersion: simulation?.internalGrantVersion ?? null, simulationBasis,
    formalApprovalVersion: usesArtifact(operation) && validArtifact(input) ? input.artifact.formalApprovalVersion : null,
    templateVersion: usesArtifact(operation) && validArtifact(input) ? input.artifact.templateVersion : null,
    artifactVersion: usesArtifact(operation) && validArtifact(input) ? input.artifact.artifactVersion : null,
    boundary: operation === 'payroll-simulate' ? 'internal-calculation' : operation === 'payroll-view-simulation' ? 'employee-view'
      : usesArtifact(operation) ? 'formal-preflight' : operation === 'read-office-settings' ? 'static-settings' : 'workflow',
  };
  return previous && !sameAttendancePrivilegePin(previous, receipt) ? unavailable : { status: 'allowed', receipt };
}
