import { describe, expect, it } from 'vitest'
import { checkPayrollSendEvidence, type PayrollSendEvidenceInput } from './checkPayrollSendEvidence'

const evidence = (ref: string, version = 'v1') => ({ ref, version })
const binding = {
  product: {
    productRef: 'synthetic-product', productVersion: 'product-v2',
    connectorRef: 'synthetic-connector', connectorVersion: 'connector-v5', mappingVersion: 'mapping-v5',
  },
  scope: {
    workspaceRef: 'synthetic-org', employerRef: 'synthetic-employer',
    periodRef: 'synthetic-period', selectionRef: 'synthetic-selection',
  },
  snapshot: evidence('synthetic-frozen'),
  artifact: evidence('synthetic-batch'),
  destination: evidence('synthetic-receiver'),
}
const authority = { actorRef: 'synthetic-requester', grantVersion: 'grant-v2', externalSend: 'allowed' } as const
const approvalAuthority = { actorRef: 'synthetic-approver', grantVersion: 'approval-grant-v1', externalSend: 'allowed' } as const
const coverage = {
  fields: 'passed', period: 'passed', receivingTime: 'passed', receivingAmounts: 'passed',
  revocation: 'passed', scopeCostsAndTerms: 'passed',
} as const
const fixture = {
  mode: 'enabled',
  nowSecond: 1000,
  current: {
    binding, stateEpoch: 'epoch-7', requester: authority, approver: approvalAuthority,
    expectedConnectorReceipt: evidence('fixture-product-receipt'),
    expectedConfirmationReceipt: evidence('fixture-human-confirmation'),
    expectedHistoryReceipt: evidence('fixture-no-attempt'),
  },
  intent: { requestRef: 'synthetic-request', actorRef: authority.actorRef, binding },
  connector: { status: 'verified', receipt: evidence('fixture-product-receipt'), binding, coverage },
  confirmation: {
    kind: 'explicit-human-send', receipt: evidence('fixture-human-confirmation'),
    requestRef: 'synthetic-request', requesterRef: authority.actorRef, requesterGrantVersion: authority.grantVersion,
    approverRef: approvalAuthority.actorRef, approverGrantVersion: approvalAuthority.grantVersion,
    stateEpoch: 'epoch-7', binding, confirmedAtSecond: 990, expiresAtSecond: 1100,
  },
  deliveryHistory: {
    scope: binding.scope, productRef: binding.product.productRef, destinationRef: binding.destination.ref,
    receipt: evidence('fixture-no-attempt'), status: 'no-prior-attempt',
  },
} satisfies PayrollSendEvidenceInput

describe('unconnected external payroll product and human approval preflight', () => {
  it('defaults OFF and holds comparison and either stop mode even with earlier evidence', () => {
    for (const mode of [undefined, 'off', 'comparison', 'stopped', 'emergency-stopped'] as const) {
      expect(checkPayrollSendEvidence({ ...fixture, mode })).toEqual({ status: 'held', reason: 'disabled' })
    }
  })

  it('returns only a synthetic candidate marker after independently supplied matching evidence', () => {
    const input = structuredClone(fixture)
    input.intent.binding = structuredClone(fixture.intent.binding)
    input.connector.binding = structuredClone(fixture.connector.binding)
    input.confirmation.binding = structuredClone(fixture.confirmation.binding)
    expect(checkPayrollSendEvidence(input)).toEqual({ status: 'synthetic-candidate' })
    expect(input).toEqual(fixture)
  })

  it('holds invalid state even if the same blank or unknown current tuple were used everywhere', () => {
    expect(checkPayrollSendEvidence({ ...fixture, current: null })).toEqual({ status: 'held', reason: 'invalid-state' })
    const blank = { ...binding, scope: { ...binding.scope, selectionRef: '' } }
    expect(checkPayrollSendEvidence({
      ...fixture, current: { ...fixture.current, binding: blank }, intent: { ...fixture.intent, binding: blank },
      connector: { ...fixture.connector, binding: blank }, confirmation: { ...fixture.confirmation, binding: blank },
    })).toEqual({ status: 'held', reason: 'invalid-state' })
  })

  it('pins product, connector, mapping, scope, snapshot, artifact and destination across all evidence', () => {
    for (const mismatch of [
      { ...binding, product: { ...binding.product, productRef: 'different-product' } },
      { ...binding, product: { ...binding.product, productVersion: 'different-version' } },
      { ...binding, product: { ...binding.product, connectorRef: 'different-connector' } },
      { ...binding, product: { ...binding.product, connectorVersion: 'different-connector-version' } },
      { ...binding, product: { ...binding.product, mappingVersion: 'different-mapping' } },
      { ...binding, scope: { ...binding.scope, workspaceRef: 'different-workspace' } },
      { ...binding, scope: { ...binding.scope, employerRef: 'different-employer' } },
      { ...binding, scope: { ...binding.scope, periodRef: 'different-period' } },
      { ...binding, scope: { ...binding.scope, selectionRef: 'different-selection' } },
      { ...binding, snapshot: evidence(binding.snapshot.ref, 'different-snapshot-version') },
      { ...binding, artifact: evidence('different-artifact') },
      { ...binding, artifact: evidence(binding.artifact.ref, 'different-artifact-version') },
      { ...binding, destination: evidence('different-destination') },
      { ...binding, destination: evidence(binding.destination.ref, 'different-destination-version') },
    ]) {
      expect(checkPayrollSendEvidence({ ...fixture, intent: { ...fixture.intent, binding: mismatch } }))
        .toEqual({ status: 'held', reason: 'intent-mismatch' })
      expect(checkPayrollSendEvidence({ ...fixture, connector: { ...fixture.connector, binding: mismatch } }))
        .toEqual({ status: 'held', reason: 'connector-not-verified' })
      expect(checkPayrollSendEvidence({ ...fixture, confirmation: { ...fixture.confirmation, binding: mismatch } }))
        .toEqual({ status: 'held', reason: 'confirmation-not-current' })
    }
  })

  it('holds revoked or unknown connectors and any unverified acceptance area', () => {
    for (const status of ['unverified', 'revoked'] as const) {
      expect(checkPayrollSendEvidence({ ...fixture, connector: { ...fixture.connector, status } }))
        .toEqual({ status: 'held', reason: 'connector-not-verified' })
    }
    for (const field of Object.keys(coverage)) {
      expect(checkPayrollSendEvidence({ ...fixture, connector: {
        ...fixture.connector, coverage: { ...coverage, [field]: 'unverified' },
      } })).toEqual({ status: 'held', reason: 'connector-not-verified' })
    }
    expect(checkPayrollSendEvidence({ ...fixture, connector: null }))
      .toEqual({ status: 'held', reason: 'connector-not-verified' })
  })

  it('requires current dedicated send authority from both requester and approver', () => {
    for (const patch of [
      { requester: { ...authority, externalSend: 'denied' as const } },
      { requester: { ...authority, actorRef: 'different-requester' } },
      { approver: null },
      { approver: { ...approvalAuthority, externalSend: 'unknown' as const } },
    ]) {
      expect(checkPayrollSendEvidence({ ...fixture, current: { ...fixture.current, ...patch } }))
        .toEqual({ status: 'held', reason: 'send-permission-not-current' })
    }
    for (const current of [
      { ...fixture.current, requester: { ...authority, grantVersion: 'new-grant-version' } },
      { ...fixture.current, approver: { ...approvalAuthority, grantVersion: 'new-approval-grant-version' } },
      { ...fixture.current, stateEpoch: 'epoch-after-restart' },
    ]) {
      expect(checkPayrollSendEvidence({ ...fixture, current }))
        .toEqual({ status: 'held', reason: 'confirmation-not-current' })
    }
  })

  it('requires a separate human event for this request and never reuses product verification as confirmation', () => {
    expect(checkPayrollSendEvidence({ ...fixture, confirmation: null }))
      .toEqual({ status: 'held', reason: 'confirmation-not-current' })
    for (const patch of [
      { kind: 'other' as const },
      { receipt: evidence(fixture.connector.receipt.ref, 'different-version') },
      { requestRef: 'different-request' },
      { requesterRef: 'different-requester' },
      { approverRef: 'different-approver' },
    ]) {
      expect(checkPayrollSendEvidence({ ...fixture, confirmation: { ...fixture.confirmation, ...patch } }))
        .toEqual({ status: 'held', reason: 'confirmation-not-current' })
    }
  })

  it('accepts explicitly authorized same-person operation but not an expired or future confirmation', () => {
    expect(checkPayrollSendEvidence({
      ...fixture,
      current: { ...fixture.current, approver: authority },
      confirmation: { ...fixture.confirmation, approverRef: authority.actorRef, approverGrantVersion: authority.grantVersion },
    })).toEqual({ status: 'synthetic-candidate' })
    expect(checkPayrollSendEvidence({ ...fixture, nowSecond: 1100 }))
      .toEqual({ status: 'held', reason: 'confirmation-not-current' })
    expect(checkPayrollSendEvidence({ ...fixture, nowSecond: 989 }))
      .toEqual({ status: 'held', reason: 'confirmation-not-current' })
    expect(checkPayrollSendEvidence({ ...fixture, nowSecond: 989.5 }))
      .toEqual({ status: 'held', reason: 'invalid-state' })
  })

  it('does not accept old receipts for the same product, salary snapshot, and destination', () => {
    expect(checkPayrollSendEvidence({
      ...fixture, connector: { ...fixture.connector, receipt: evidence(fixture.connector.receipt.ref, 'older') },
    })).toEqual({ status: 'held', reason: 'connector-not-verified' })
    expect(checkPayrollSendEvidence({
      ...fixture, current: { ...fixture.current, expectedConfirmationReceipt: null },
    })).toEqual({ status: 'held', reason: 'confirmation-not-current' })
    expect(checkPayrollSendEvidence({
      ...fixture, deliveryHistory: { ...fixture.deliveryHistory, receipt: evidence(fixture.deliveryHistory.receipt.ref, 'older') },
    })).toEqual({ status: 'held', reason: 'history-not-clear' })
  })

  it('does not propose retrying pending, unconfirmed, already sent or missing history', () => {
    for (const status of ['pending', 'unconfirmed', 'sent', 'unknown'] as const) {
      expect(checkPayrollSendEvidence({ ...fixture, deliveryHistory: { ...fixture.deliveryHistory, status } }))
        .toEqual({ status: 'held', reason: 'history-not-clear' })
    }
    expect(checkPayrollSendEvidence({ ...fixture, deliveryHistory: null }))
      .toEqual({ status: 'held', reason: 'history-not-clear' })
    expect(checkPayrollSendEvidence({ ...fixture, deliveryHistory: {
      ...fixture.deliveryHistory, scope: { ...binding.scope, selectionRef: 'different-selection' },
    } })).toEqual({ status: 'held', reason: 'history-not-clear' })
  })
})
