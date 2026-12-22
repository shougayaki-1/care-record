import { z } from 'zod'
import { matchesPayrollDeliveryBinding } from './checkPayrollSendEvidence'

const token = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/)
const gate = z.strictObject({
  access: z.literal('allowed'),
  actorRef: token,
  binding: z.unknown(),
  stateEpoch: token,
  grantVersion: token,
})

// Reuse the #305 whole-second/whole-yen values with a narrower normalized
// opaque ID. Do not convert units, round, or match a name to an ID.
const row = z.strictObject({
  id: token,
  workedSeconds: z.int().nonnegative(),
  grossYen: z.int(),
})
const rows = z.array(row).min(1).max(1000)
const batchKeys = ['source', 'binding', 'coverage', 'units', 'rows'] as const
type Row = z.output<typeof row>

function hasBatchHeader(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const candidate = value as Readonly<Record<string, unknown>>
  return Object.keys(candidate).length === batchKeys.length && batchKeys.every(key => Object.hasOwn(candidate, key))
    && candidate.coverage === 'complete' && candidate.units === 'seconds-and-gross-yen'
}

function hasBoundedRows(value: unknown): value is readonly unknown[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 1000
}

function sharesRawRows(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a === b) return true
  const left = new Set<unknown>(a.filter(value => value !== null && typeof value === 'object'))
  return b.some(value => left.has(value))
}

type Result =
  | Readonly<{ status: 'comparison-only'; result: 'matches' }>
  | Readonly<{ status: 'held'; reason: 'unavailable' | 'unverified-coverage' | 'different-target' | 'evidence-not-independent'
      | 'different-fields' | 'different-values' }>

const held = (reason: Extract<Result, { status: 'held' }>['reason']): Result => ({ status: 'held', reason })

function indexRows(rows: readonly Row[]): Map<string, Row> | null {
  const index = new Map<string, Row>()
  for (const item of rows) {
    if (index.has(item.id)) return null
    index.set(item.id, item)
  }
  return index
}

/**
 * Pure comparison of the normalized output and receiver evidence. The caller
 * must obtain independent current scope/permission observations before and
 * after retrieval, and complete snapshots from the approved scoped sources.
 * Keep the canonical output and actual receiver observation independent.
 * Tags and reference checks detect wiring errors, not manufactured evidence.
 * No caller, source, product registration, storage, send or retry is wired.
 * Even an exact match is not confirmation of a delivery, a payroll result or
 * product support. Unknown, partial and empty observations stay held.
 */
export function comparePayrollReceivingEvidence(input: Readonly<{
  accessBefore: unknown
  accessAfter: unknown
  output: unknown
  receiver: unknown
}>): Result {
  try {
    const before = gate.safeParse(input?.accessBefore)
    if (!before.success) return held('unavailable')
    const after = gate.safeParse(input.accessAfter)
    if (!after.success || !matchesPayrollDeliveryBinding(after.data.binding, before.data.binding)
      || after.data.actorRef !== before.data.actorRef || after.data.stateEpoch !== before.data.stateEpoch || after.data.grantVersion !== before.data.grantVersion) {
      return held('unavailable')
    }

    const { output, receiver } = input
    if (output !== null && typeof output === 'object' && output === receiver) return held('evidence-not-independent')
    if (!hasBatchHeader(output) || !hasBatchHeader(receiver)) return held('unverified-coverage')
    if (output.source !== 'canonical-output' || receiver.source !== 'receiver-observation') return held('evidence-not-independent')
    if (!matchesPayrollDeliveryBinding(output.binding, before.data.binding)
      || !matchesPayrollDeliveryBinding(receiver.binding, before.data.binding)) return held('different-target')

    // Check raw references once, before schema parsing can clone them and
    // make a reused source look independent. Read neither list on a scope hold.
    const outboundRows = output.rows
    const inboundRows = receiver.rows
    if (!hasBoundedRows(outboundRows) || !hasBoundedRows(inboundRows)) return held('unverified-coverage')
    if (sharesRawRows(outboundRows, inboundRows)) return held('evidence-not-independent')
    const expected = rows.safeParse(outboundRows)
    const actual = rows.safeParse(inboundRows)
    if (!expected.success || !actual.success) return held('unverified-coverage')

    const expectedRows = indexRows(expected.data)
    const actualRows = indexRows(actual.data)
    if (!expectedRows || !actualRows || expectedRows.size !== actualRows.size) return held('different-fields')
    if ([...expectedRows.keys()].some(id => !actualRows.has(id))) return held('different-fields')
    for (const [id, expectedRow] of expectedRows) {
      const actualRow = actualRows.get(id)
      if (actualRow?.workedSeconds !== expectedRow.workedSeconds || actualRow.grossYen !== expectedRow.grossYen) {
        return held('different-values')
      }
    }
    return { status: 'comparison-only', result: 'matches' }
  } catch {
    return held('unavailable')
  }
}
