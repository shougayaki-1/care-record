/** #281 §9 / #286 data-disclosure policy over authoritative connector evidence. Not OAuth or a shared gate. */
type Disclosure =
  | 'non-personal-settings'
  | 'non-personal-statistics'
  | 'pseudonymized'
  | 'named-attendance'
  | 'payroll'
  | 'care-record';

type Operation = 'read' | 'simulate' | 'draft' | 'apply-change' | 'finalize' | 'external-send';
type Grant = Readonly<{ operation: Operation; disclosure: Disclosure }>;
type Binding = Readonly<{
  actor: string;
  office: string;
  connector: string;
  generation: number;
}>;
type Confirmation = Readonly<Binding & {
  operation: Operation;
  disclosure: Disclosure;
  candidateRevision: string;
  unused: boolean;
  current: boolean;
}>;

export type AttendanceMcpConsentInput = Readonly<{
  // The result is supplied by the independent #285 shared gate. Missing means unconfirmed.
  sharedGate?: 'passes' | 'denies';
  capabilityEnabled: boolean;
  requestedBinding: Binding;
  consent?: Readonly<{
    active: boolean;
    identityConfirmationCurrent: boolean;
    binding: Binding;
    grants: readonly Grant[];
    independentlyApprovedSensitiveClasses: readonly Disclosure[];
  }>;
  operation: Operation;
  disclosure: Disclosure;
  // Whether a summary satisfies a future approved minimization policy. Do not set a count threshold here.
  safeSummary?: boolean;
  candidateRevision?: string;
  browserConfirmation?: Confirmation;
}>;

type McpDecision =
  | { permittedByMcpConsent: true }
  | {
    permittedByMcpConsent: false;
    reason: 'shared-gate' | 'consent' | 'disclosure' | 'unsafe-summary' | 'confirmation' | 'outside-scope';
  };

function sameBinding(a: Binding, b: Binding): boolean {
  return a.actor === b.actor && a.office === b.office && a.connector === b.connector && a.generation === b.generation;
}

/** Only persisted, positive, nonreusable connection epochs can bind consent. */
export function isAttendanceMcpConnectionGeneration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function evaluateAttendanceMcpConsent(request: AttendanceMcpConsentInput): McpDecision {
  const { operation, disclosure, consent, requestedBinding, browserConfirmation } = request;
  if (request.sharedGate !== 'passes') return { permittedByMcpConsent: false, reason: 'shared-gate' };
  if (operation === 'external-send') return { permittedByMcpConsent: false, reason: 'outside-scope' };
  if (request.capabilityEnabled !== true || consent?.active !== true || consent.identityConfirmationCurrent !== true
    || !consent.binding || !requestedBinding || !isAttendanceMcpConnectionGeneration(requestedBinding.generation)
    || !sameBinding(consent.binding, requestedBinding)) {
    return { permittedByMcpConsent: false, reason: 'consent' };
  }
  const nonPersonal = disclosure === 'non-personal-settings' || disclosure === 'non-personal-statistics';
  if (!consent.grants.some(grant => grant.operation === operation && grant.disclosure === disclosure)
    || (!nonPersonal && !consent.independentlyApprovedSensitiveClasses.includes(disclosure))) {
    return { permittedByMcpConsent: false, reason: 'disclosure' };
  }
  if (disclosure === 'non-personal-statistics' && request.safeSummary !== true) {
    return { permittedByMcpConsent: false, reason: 'unsafe-summary' };
  }
  if (operation === 'apply-change' || operation === 'finalize') {
    if (!request.candidateRevision || !browserConfirmation?.unused || !browserConfirmation.current
      || !sameBinding(browserConfirmation, requestedBinding)
      || browserConfirmation.disclosure !== disclosure
      || browserConfirmation.operation !== operation
      || browserConfirmation.candidateRevision !== request.candidateRevision) {
      return { permittedByMcpConsent: false, reason: 'confirmation' };
    }
  }

  return { permittedByMcpConsent: true };
}
