/**
 * #281 §9 / #285 synthetic specification only. No application caller.
 * These facts come from test fixtures, not from a request, token, or database.
 * Passing this model is neither effective authorization nor a rollout decision.
 */

type Channel = 'web' | 'api' | 'mcp' | 'job';
type Mode = 'off' | 'comparison' | 'formal' | 'normal-stop' | 'emergency-stop';
type Projection = 'historical' | 'comparison' | 'current';
type Capability =
  | 'view-own'
  | 'view-detail'
  | 'view-employer-total'
  | 'request-own-correction'
  | 'edit-other'
  | 'approve'
  | 'finalize'
  | 'reopen'
  | 'simulate'
  | 'export-formal'
  | 'configure'
  | 'view-audit'
  | 'recalculate';

type Target = Readonly<{
  tenantMatches: boolean;
  sameOffice: boolean;
  isSelf: boolean;
  // Independent affirmative facts; employer identity does not confer visibility.
  employerLinkVerified?: boolean;
  aggregateScopeGranted?: boolean;
  aggregateProjection?: 'minimum-totals' | 'contains-detail';
}>;

type Stage =
  | Readonly<{ phase: 'admit' }>
  | Readonly<{ phase: 'execute' | 'commit'; expectedModeVersion: number; expectedResultVersion: number }>;

export type SyntheticAttendanceRequest = Readonly<{
  channel: Channel;
  capability: Capability;
  mode?: Mode;
  projection?: Projection;
  stage: Stage;
  modeVersion: number;
  resultVersion: number;
  actor: Readonly<{
    active: boolean;
    officeMembership: boolean;
    grants: readonly Capability[];
  }>;
  target: Target;
  // Mapping actors to self-approval / role-separation decisions is upstream.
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

type SyntheticAttendanceDecision =
  | Readonly<{ sharedGate: 'passes'; projection: 'existing-scope' | 'minimum-totals' }>
  | Readonly<{ sharedGate: 'denies'; reason: Denial }>;

const readCapabilities = new Set<Capability>(['view-own', 'view-detail', 'view-employer-total', 'view-audit']);
const separationCapabilities = new Set<Capability>(['approve', 'finalize', 'reopen', 'export-formal']);
const compareCapabilities = new Set<Capability>([...readCapabilities, 'simulate', 'recalculate']);

function deny(reason: Denial): SyntheticAttendanceDecision {
  return { sharedGate: 'denies', reason };
}

export function evaluateSyntheticAttendanceAccess(request: SyntheticAttendanceRequest): SyntheticAttendanceDecision {
  const { actor, capability, channel, mode, projection, stage, target } = request;
  const read = readCapabilities.has(capability);

  if (mode !== 'comparison' && mode !== 'formal' && mode !== 'normal-stop') return deny('unavailable');
  // Job provenance is an already-resolved fixture fact, not a request flag.
  if ((channel === 'job') !== (capability === 'recalculate')) return deny('capability');
  if ((mode === 'comparison' && !compareCapabilities.has(capability)) || (mode === 'normal-stop' && !read)) {
    return deny('unavailable');
  }
  if (read && projection !== 'historical' && projection !== 'comparison' && projection !== 'current') return deny('projection');
  if (mode === 'normal-stop' && projection !== 'historical') return deny('projection');
  // Comparison outputs are never labelled as current/formal, or assumed to be
  // trusted history. The fixture deliberately does not resolve access to other projections.
  if (mode === 'comparison' && read && projection !== 'comparison') return deny('projection');

  if (!actor.active || !actor.officeMembership || !target.tenantMatches) return deny('scope');
  if (!actor.grants.includes(capability)) return deny('capability');

  if (capability === 'view-employer-total') {
    if (!target.employerLinkVerified || !target.aggregateScopeGranted) return deny('scope');
    if (target.aggregateProjection !== 'minimum-totals') return deny('projection');
  } else if (!target.sameOffice) {
    return deny('scope');
  }

  if ((capability === 'view-own' || capability === 'request-own-correction') && !target.isSelf) return deny('scope');
  if (capability === 'edit-other' && target.isSelf) return deny('scope');
  if (separationCapabilities.has(capability) && request.separationPermits !== true) return deny('separation');
  if (capability === 'approve' && target.isSelf && request.selfApprovalPermits !== true) return deny('separation');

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

  // This matrix intentionally gives the same shared result for the three
  // request adapters. It does not model MCP disclosure/consent (#286) or an export (#305).
  return { sharedGate: 'passes', projection: capability === 'view-employer-total' ? 'minimum-totals' : 'existing-scope' };
}
