import { permitsAggregateDisclosure, type AggregateDisclosure } from './aggregateDisclosure';

/**
 * #281 §9 / #285 policy over facts resolved by a trusted application boundary.
 * Do not construct these facts from client payloads or infer them from legacy roles.
 * A pass is a shared policy decision, not authentication, RLS or MCP disclosure.
 */

export type AttendanceAccessChannel = 'web' | 'api' | 'mcp' | 'job';
export type AttendanceFeatureMode = 'off' | 'comparison' | 'formal' | 'normal-stop' | 'emergency-stop';
export type AttendanceReadProjection = 'historical' | 'comparison' | 'current';
const readCapabilities = ['view-own', 'view-detail', 'view-employer-total', 'view-audit'] as const;
export type AttendanceReadCapability = (typeof readCapabilities)[number];

const attendanceCapabilities = [
  ...readCapabilities, 'request-own-correction', 'edit-other', 'approve', 'finalize', 'reopen',
  'simulate', 'export-formal', 'configure', 'recalculate',
] as const;
export type AttendanceCapability = (typeof attendanceCapabilities)[number];

export function isAttendanceReadCapability(value: unknown): value is AttendanceReadCapability {
  return readCapabilities.some((capability) => value === capability);
}

export function isAttendanceReadProjection(value: unknown): value is AttendanceReadProjection {
  return value === 'historical' || value === 'comparison' || value === 'current';
}

export function isAttendanceUserChannel(value: unknown): value is Exclude<AttendanceAccessChannel, 'job'> {
  return value === 'web' || value === 'api' || value === 'mcp';
}

type Target = Readonly<{
  tenantMatches: boolean;
  sameOffice: boolean;
  isSelf: boolean;
  // Independent affirmative facts; employer identity does not confer visibility.
  employerLinkVerified?: boolean;
  aggregateScopeGranted?: boolean;
  disclosure?: AggregateDisclosure;
  aggregateProjection?: 'minimum-totals' | 'contains-detail';
}>;

type Stage =
  | Readonly<{ phase: 'admit' }>
  | Readonly<{ phase: 'execute' | 'commit'; expectedModeVersion: number; expectedResultVersion: number }>;

export type ResolvedAttendanceAccess = Readonly<{
  channel: AttendanceAccessChannel;
  capability: AttendanceCapability;
  mode?: AttendanceFeatureMode;
  projection?: AttendanceReadProjection;
  stage: Stage;
  modeVersion: number;
  resultVersion: number;
  actor: Readonly<{
    active: boolean;
    officeMembership: boolean;
    grants: readonly AttendanceCapability[];
  }>;
  target: Target;
  // Mapping actors to self-approval / role-separation decisions is upstream.
  // Private worker-day projection verified by readAccess, never population statistics.
  exactWorkerTotal?: boolean;
  separationPermits?: boolean;
  selfApprovalPermits?: boolean;
  // Version and external-use evidence are independent of an export grant.
  finalResultCurrent?: boolean;
  formalPayrollUseApproved?: boolean;
}>;

type Denial =
  | 'unavailable'
  | 'scope'
  | 'capability'
  | 'projection'
  | 'separation'
  | 'stale'
  | 'formal-export-prerequisites';

export type AttendancePolicyDecision =
  | Readonly<{ sharedGate: 'passes'; projection: 'existing-scope' | 'minimum-totals' }>
  | Readonly<{ sharedGate: 'denies'; reason: Denial }>;

const separationCapabilities = new Set<AttendanceCapability>(['approve', 'finalize', 'reopen', 'export-formal']);
const compareCapabilities = new Set<AttendanceCapability>([...readCapabilities, 'simulate', 'recalculate']);

function deny(reason: Denial): AttendancePolicyDecision {
  return { sharedGate: 'denies', reason };
}

export function evaluateAttendanceAccess(request: ResolvedAttendanceAccess): AttendancePolicyDecision {
  const mode = request.mode;
  if (mode !== 'comparison' && mode !== 'formal' && mode !== 'normal-stop') return deny('unavailable');

  const { actor, capability, channel, projection, stage, target } = request;
  const read = isAttendanceReadCapability(capability);
  // Job provenance must be resolved upstream, not taken from a request flag.
  if ((!isAttendanceUserChannel(channel) && channel !== 'job') || !attendanceCapabilities.includes(capability)) {
    return deny('capability');
  }
  if ((channel === 'job') !== (capability === 'recalculate')) return deny('capability');
  if ((mode === 'comparison' && !compareCapabilities.has(capability)) || (mode === 'normal-stop' && !read)) {
    return deny('unavailable');
  }
  if (read && !isAttendanceReadProjection(projection)) return deny('projection');
  if (mode === 'normal-stop' && projection !== 'historical') return deny('projection');
  // Comparison outputs are never labelled as current/formal, or assumed to be
  // trusted history.
  if (mode === 'comparison' && read && projection !== 'comparison') return deny('projection');

  if (actor?.active !== true || actor.officeMembership !== true || target?.tenantMatches !== true) return deny('scope');
  if (!Array.isArray(actor.grants) || !actor.grants.includes(capability)) return deny('capability');

  if (capability === 'view-employer-total') {
    if (target.employerLinkVerified !== true || target.aggregateScopeGranted !== true) return deny('scope');
    if (target.aggregateProjection !== 'minimum-totals') return deny('projection');
    if (request.exactWorkerTotal === true) {
      if (channel !== 'web' || mode !== 'comparison' || projection !== 'comparison'
        || stage?.phase !== 'admit' || target.disclosure !== undefined) return deny('projection');
    } else if (!permitsAggregateDisclosure(target.disclosure, request.resultVersion)) return deny('projection');
  } else if (target.sameOffice !== true) {
    return deny('scope');
  }

  if ((capability === 'view-own' || capability === 'request-own-correction') && target.isSelf !== true) return deny('scope');
  if (capability === 'edit-other' && target.isSelf !== false) return deny('scope');
  if (separationCapabilities.has(capability) && request.separationPermits !== true) return deny('separation');
  if (capability === 'approve' && target.isSelf !== false &&
      (target.isSelf !== true || request.selfApprovalPermits !== true)) {
    return deny('separation');
  }

  if (!Number.isSafeInteger(request.modeVersion) || request.modeVersion < 0 ||
      !Number.isSafeInteger(request.resultVersion) || request.resultVersion < 0 ||
      (stage?.phase !== 'admit' && stage?.phase !== 'execute' && stage?.phase !== 'commit')) {
    return deny('stale');
  }
  if (stage.phase !== 'admit' && (
    stage.expectedModeVersion !== request.modeVersion || stage.expectedResultVersion !== request.resultVersion
  )) {
    return deny('stale');
  }
  if (capability === 'export-formal' && (
    request.finalResultCurrent !== true || request.formalPayrollUseApproved !== true
  )) {
    return deny('formal-export-prerequisites');
  }

  // Other gates (including MCP disclosure/consent (#286) and actual export
  // (#305)) are additive. Do not use this result on its own to deliver data.
  return { sharedGate: 'passes', projection: capability === 'view-employer-total' ? 'minimum-totals' : 'existing-scope' };
}
