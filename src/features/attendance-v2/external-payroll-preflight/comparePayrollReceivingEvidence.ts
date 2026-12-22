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

// This is the existing #305 whole-second / whole-yen row contract after the
// product adapter has independently matched its fields. No implicit unit
// conversion, fractional rounding, rate lookup, or name-to-ID matching.
const row = z.strictObject({
  id: token,
  workedSeconds: z.int().nonnegative(),
  grossYen: z.int(),
})
const batch = z.strictObject({
  binding: z.unknown(),
  coverage: z.literal('complete'),
  units: z.literal('seconds-and-gross-yen'),
  rows: z.array(row).min(1).max(1000),
})
type Row = z.output<typeof row>

function hasBatchHeader(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const candidate = value as Readonly<Record<string, unknown>>
  return candidate.coverage === 'complete' && candidate.units === 'seconds-and-gross-yen'
}
type Result =
  | Readonly<{ status: 'comparison-only'; result: 'matches' }>
  | Readonly<{ status: 'held'; reason: 'unavailable' | 'unverified-coverage' | 'different-target' | 'different-fields' | 'different-values' }>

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
 * Neither request fields nor these matching values prove any such authority.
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
    if (!hasBatchHeader(output) || !hasBatchHeader(receiver)) return held('unverified-coverage')
    if (!matchesPayrollDeliveryBinding(output.binding, before.data.binding)
      || !matchesPayrollDeliveryBinding(receiver.binding, before.data.binding)) return held('different-target')
    const expected = batch.safeParse(output)
    const actual = batch.safeParse(receiver)
    if (!expected.success || !actual.success) return held('unverified-coverage')

    const expectedRows = indexRows(expected.data.rows)
    const actualRows = indexRows(actual.data.rows)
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
