/** #281 §9 / #286 synthetic contract. No MCP server, OAuth, storage or application caller. */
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

export type SyntheticMcpRequest = Readonly<{
  // The result is supplied by a synthetic shared gate. Missing means unconfirmed.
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
  | { permittedByMcpFixture: true }
  | {
    permittedByMcpFixture: false;
    reason: 'shared-gate' | 'consent' | 'disclosure' | 'unsafe-summary' | 'confirmation' | 'outside-scope';
  };

function sameBinding(a: Binding, b: Binding): boolean {
  return a.actor === b.actor && a.office === b.office && a.connector === b.connector && a.generation === b.generation;
}

export function evaluateSyntheticMcpConsent(request: SyntheticMcpRequest): McpDecision {
  const { operation, disclosure, consent, requestedBinding, browserConfirmation } = request;
  if (request.sharedGate !== 'passes') return { permittedByMcpFixture: false, reason: 'shared-gate' };
  if (operation === 'external-send') return { permittedByMcpFixture: false, reason: 'outside-scope' };
  if (!request.capabilityEnabled || !consent?.active || !consent.identityConfirmationCurrent || !sameBinding(consent.binding, requestedBinding)) {
    return { permittedByMcpFixture: false, reason: 'consent' };
  }
  const nonPersonal = disclosure === 'non-personal-settings' || disclosure === 'non-personal-statistics';
  if (!consent.grants.some(grant => grant.operation === operation && grant.disclosure === disclosure)
    || (!nonPersonal && !consent.independentlyApprovedSensitiveClasses.includes(disclosure))) {
    return { permittedByMcpFixture: false, reason: 'disclosure' };
  }
  if (disclosure === 'non-personal-statistics' && request.safeSummary !== true) {
    return { permittedByMcpFixture: false, reason: 'unsafe-summary' };
  }
  if (operation === 'apply-change' || operation === 'finalize') {
    if (!request.candidateRevision || !browserConfirmation?.unused || !browserConfirmation.current
      || !sameBinding(browserConfirmation, requestedBinding)
      || browserConfirmation.disclosure !== disclosure
      || browserConfirmation.operation !== operation
      || browserConfirmation.candidateRevision !== request.candidateRevision) {
      return { permittedByMcpFixture: false, reason: 'confirmation' };
    }
  }

  return { permittedByMcpFixture: true };
}
