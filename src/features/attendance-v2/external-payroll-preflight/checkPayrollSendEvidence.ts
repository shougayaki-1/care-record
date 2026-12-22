type Evidence = Readonly<{ ref: string; version: string }>

type Product = Readonly<{
  productRef: string
  productVersion: string
  connectorRef: string
  connectorVersion: string
  mappingVersion: string
}>
type Scope = Readonly<{
  workspaceRef: string
  employerRef: string
  periodRef: string
  selectionRef: string
}>
type Binding = Readonly<{
  product: Product
  scope: Scope
  snapshot: Evidence
  artifact: Evidence
  destination: Evidence
}>

const requiredCoverage = [
  'fields', 'period', 'receivingTime', 'receivingAmounts', 'revocation', 'scopeCostsAndTerms',
] as const

type ConnectorEvidence = Readonly<{
  status: 'verified' | 'unverified' | 'revoked'
  receipt: Evidence
  binding: Binding
  coverage: Readonly<Record<typeof requiredCoverage[number], 'passed' | 'unverified' | 'failed'>>
}>
type Authority = Readonly<{
  actorRef: string
  grantVersion: string
  externalSend: 'allowed' | 'denied' | 'unknown'
}>
type SendIntent = Readonly<{
  requestRef: string
  actorRef: string
  binding: Binding
}>
type HumanConfirmation = Readonly<{
  kind: 'explicit-human-send' | 'other'
  receipt: Evidence
  requestRef: string
  requesterRef: string
  requesterGrantVersion: string
  approverRef: string
  approverGrantVersion: string
  stateEpoch: string
  binding: Binding
  confirmedAtSecond: number
  expiresAtSecond: number
}>
type CurrentState = Readonly<{
  binding: Binding
  stateEpoch: string
  requester: Authority | null
  approver: Authority | null
  expectedConnectorReceipt: Evidence | null
  expectedConfirmationReceipt: Evidence | null
  expectedHistoryReceipt: Evidence | null
}>
type DeliveryHistory = Readonly<{
  scope: Scope
  productRef: string
  destinationRef: string
  receipt: Evidence
  status: 'no-prior-attempt' | 'pending' | 'unconfirmed' | 'sent' | 'unknown'
}>

export type PayrollSendEvidenceInput = Readonly<{
  mode?: 'off' | 'comparison' | 'enabled' | 'stopped' | 'emergency-stopped'
  nowSecond: number
  current: CurrentState | null
  intent: SendIntent | null
  connector: ConnectorEvidence | null
  confirmation: HumanConfirmation | null
  deliveryHistory: DeliveryHistory | null
}>

type HoldReason =
  | 'disabled'
  | 'invalid-state'
  | 'intent-mismatch'
  | 'send-permission-not-current'
  | 'connector-not-verified'
  | 'confirmation-not-current'
  | 'history-not-clear'
type Result =
  | Readonly<{ status: 'held'; reason: HoldReason }>
  | Readonly<{ status: 'synthetic-candidate' }>

const held = (reason: HoldReason): Result => ({ status: 'held', reason })
const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
const time = (value: number): boolean => Number.isSafeInteger(value) && value >= 0
const validEvidence = (value: Evidence): boolean => value != null && id(value.ref) && id(value.version)
const sameEvidence = (a: Evidence, b: Evidence | null): boolean =>
  validEvidence(a) && b != null && a.ref === b.ref && a.version === b.version

function validBinding(value: Binding): boolean {
  return value != null && value.product != null && value.scope != null
    && [value.product.productRef, value.product.productVersion, value.product.connectorRef,
      value.product.connectorVersion, value.product.mappingVersion,
      value.scope.workspaceRef, value.scope.employerRef, value.scope.periodRef, value.scope.selectionRef].every(id)
    && [value.snapshot, value.artifact, value.destination].every(validEvidence)
}

function sameScope(value: Scope, expected: Scope): boolean {
  return value != null && value.workspaceRef === expected.workspaceRef && value.employerRef === expected.employerRef
    && value.periodRef === expected.periodRef && value.selectionRef === expected.selectionRef
}

function sameBinding(value: Binding, expected: Binding): boolean {
  return value != null && value.product != null
    && value.product.productRef === expected.product.productRef
    && value.product.productVersion === expected.product.productVersion
    && value.product.connectorRef === expected.product.connectorRef
    && value.product.connectorVersion === expected.product.connectorVersion
    && value.product.mappingVersion === expected.product.mappingVersion
    && sameScope(value.scope, expected.scope) && sameEvidence(value.snapshot, expected.snapshot)
    && sameEvidence(value.artifact, expected.artifact) && sameEvidence(value.destination, expected.destination)
}

/** Reuse the same logical delivery pin in read-only receiving comparison.
 * Matching pins do not attest their origin or imply permission or delivery.
 */
export function matchesPayrollDeliveryBinding(value: unknown, expected: unknown): boolean {
  if (value === null || expected === null || typeof value !== 'object' || typeof expected !== 'object') return false
  const left = value as Binding
  const right = expected as Binding
  return validBinding(left) && validBinding(right) && sameBinding(left, right)
}

function approvedAuthority(value: Authority | null): value is Authority {
  return value != null && id(value.actorRef) && id(value.grantVersion) && value.externalSend === 'allowed'
}

/**
 * Unconnected synthetic preflight, not permission to send or pay. A future trusted
 * server must obtain current state, actual artifact and target records, independent
 * product verification, dedicated authenticated human approval, and history. The
 * expected receipt pins in current state must not be copied from the proposal. This
 * function only compares them; opaque IDs and status fields are not proof of origin.
 * History must be checked against the logical delivery scope (including overlapping
 * worker selections), not reset for each request, connector revision, or snapshot.
 * Any future sender also needs an atomic uniqueness/authorization claim at dispatch
 * and reconciliation after uncertain responses; this code does neither.
 */
export function checkPayrollSendEvidence(input: PayrollSendEvidenceInput): Result {
  if (input.mode !== 'enabled') return held('disabled')
  const { current, intent, connector, confirmation, deliveryHistory, nowSecond } = input
  if (current == null || !time(nowSecond) || !id(current.stateEpoch)
    || !validBinding(current.binding)) return held('invalid-state')
  if (intent == null || !id(intent.requestRef) || !id(intent.actorRef)
    || !sameBinding(intent.binding, current.binding)) return held('intent-mismatch')
  const { requester, approver } = current
  if (!approvedAuthority(requester) || !approvedAuthority(approver)
    || requester.actorRef !== intent.actorRef) return held('send-permission-not-current')

  if (connector == null || connector.status !== 'verified' || !sameEvidence(connector.receipt, current.expectedConnectorReceipt)
    || !sameBinding(connector.binding, current.binding)
    || !requiredCoverage.every(key => connector.coverage?.[key] === 'passed')) return held('connector-not-verified')

  if (confirmation == null || confirmation.kind !== 'explicit-human-send'
    || !sameEvidence(confirmation.receipt, current.expectedConfirmationReceipt)
    || confirmation.receipt.ref === connector.receipt.ref
    || confirmation.requestRef !== intent.requestRef || confirmation.requesterRef !== requester.actorRef
    || confirmation.requesterGrantVersion !== requester.grantVersion || confirmation.approverRef !== approver.actorRef
    || confirmation.approverGrantVersion !== approver.grantVersion || confirmation.stateEpoch !== current.stateEpoch
    || !sameBinding(confirmation.binding, current.binding)
    || !time(confirmation.confirmedAtSecond) || !time(confirmation.expiresAtSecond)
    || confirmation.confirmedAtSecond > nowSecond || nowSecond >= confirmation.expiresAtSecond) {
    return held('confirmation-not-current')
  }

  if (deliveryHistory == null || deliveryHistory.status !== 'no-prior-attempt'
    || !sameEvidence(deliveryHistory.receipt, current.expectedHistoryReceipt)
    || !sameScope(deliveryHistory.scope, current.binding.scope)
    || deliveryHistory.productRef !== current.binding.product.productRef
    || deliveryHistory.destinationRef !== current.binding.destination.ref) return held('history-not-clear')

  return { status: 'synthetic-candidate' }
}
