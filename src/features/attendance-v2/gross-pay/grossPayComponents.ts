type VersionRef = Readonly<{ ref: string; version: string }>
type RateUnit = 'month' | 'day' | 'hour' | 'visit' | 'shift'
type QuantityUnit = 'month' | 'day' | 'second' | 'visit' | 'shift'
type RoundAtTotal = 'none' | 'floor' | 'ceiling' | 'half-up'

type Quantity = Readonly<{ unit: QuantityUnit; value: number }>
type Rate = VersionRef & Readonly<{ unit: RateUnit; yen: string }>
type LineIdentity = Readonly<{
  id: string
  component: string
  snapshotVersion: string
  source: VersionRef
}>

export type GrossPayComponentInput = LineIdentity & (
  | Readonly<{ kind: 'calculated'; quantity: Quantity | null; rate: Rate | null }>
  | Readonly<{ kind: 'supplied'; amountYen: string | null }>
)

type ExactYen = Readonly<{ numerator: string; denominator: string }>
type BreakdownLine = LineIdentity & Readonly<{ exactYen: ExactYen }> & (
  | Readonly<{ kind: 'calculated'; quantity: Quantity; rate: Rate }>
  | Readonly<{ kind: 'supplied'; amountYen: string }>
)

type HoldReason =
  | 'invalid-snapshot'
  | 'invalid-rounding'
  | 'missing-lines'
  | 'invalid-line'
  | 'duplicate-line'
  | 'snapshot-mismatch'
  | 'invalid-source'
  | 'unresolved-rate'
  | 'rate-conflict'
  | 'unit-mismatch'
  | 'invalid-quantity'
  | 'invalid-amount'

type GrossPayDraft =
  | Readonly<{ status: 'held'; reason: HoldReason; lineId?: string }>
  | Readonly<{
    status: 'draft'
    snapshotVersion: string
    lines: readonly BreakdownLine[]
    exactTotalYen: ExactYen
    rounding: RoundAtTotal
    roundedTotalYen: string | null
  }>

const ZERO = BigInt(0)
const ONE = BigInt(1)
const SECONDS_PER_HOUR = BigInt(3600)
const DECIMAL_PLACES = 18
const DECIMAL_SCALE = BigInt('1000000000000000000')
const YEN_DENOMINATOR = DECIMAL_SCALE * SECONDS_PER_HOUR

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value
}

function validRef(value: VersionRef | null | undefined): value is VersionRef {
  return value != null && validId(value.ref) && validId(value.version)
}

// Finite plain decimals only. Inputs outside the supported precision are held, never rounded.
function exactDecimal(value: unknown): bigint | null {
  if (typeof value !== 'string' || value.trim() !== value) return null
  const match = /^(0|[1-9][0-9]{0,17})(?:\.([0-9]{1,18}))?$/.exec(value)
  if (!match) return null
  return BigInt(match[1]) * DECIMAL_SCALE + BigInt((match[2] ?? '').padEnd(DECIMAL_PLACES, '0'))
}

function requiredQuantityUnit(unit: RateUnit): QuantityUnit | undefined {
  switch (unit) {
    case 'hour': return 'second'
    case 'month':
    case 'day':
    case 'visit':
    case 'shift': return unit
    default: return undefined
  }
}

function exactYen(amount: bigint): ExactYen {
  let a = amount
  let b = YEN_DENOMINATOR
  while (b !== ZERO) {
    const remainder = a % b
    a = b
    b = remainder
  }
  return { numerator: (amount / a).toString(), denominator: (YEN_DENOMINATOR / a).toString() }
}

function roundedYen(amount: bigint, rounding: RoundAtTotal): string | null {
  if (rounding === 'none') return null
  const whole = amount / YEN_DENOMINATOR
  const remainder = amount % YEN_DENOMINATOR
  const addYen = rounding === 'ceiling'
    ? remainder > ZERO
    : rounding === 'half-up' && remainder * BigInt(2) >= YEN_DENOMINATOR
  return (whole + (addYen ? ONE : ZERO)).toString()
}

/**
 * Offline, unconnected gross-pay draft arithmetic; not an approval or payable amount.
 * A future authorized producer must supply a complete, unique, independently resolved set
 * from one scope-bound snapshot. This checks the supplied pins, not source authenticity,
 * worker eligibility, rate precedence, overlapping work or which amounts should be included.
 * Each rate ref/version identifies an individual resolved rate, not a multi-rate policy.
 * No quantity, display, line or export rounding is performed. Optional one-time rounding
 * applies solely to the total; exact line and total amounts always remain available.
 */
export function computeGrossPayDraft(input: Readonly<{
  snapshotVersion: string
  lines: readonly GrossPayComponentInput[]
  rounding: RoundAtTotal
}>): GrossPayDraft {
  const { snapshotVersion, lines, rounding } = input
  if (!validId(snapshotVersion)) return { status: 'held', reason: 'invalid-snapshot' }
  if (rounding !== 'none' && rounding !== 'floor' && rounding !== 'ceiling' && rounding !== 'half-up') {
    return { status: 'held', reason: 'invalid-rounding' }
  }
  if (!Array.isArray(lines) || lines.length === 0) return { status: 'held', reason: 'missing-lines' }

  const ordered: GrossPayComponentInput[] = [...lines]
  if (ordered.some(line => line == null || !validId(line.id))) {
    return { status: 'held', reason: 'invalid-line' }
  }
  ordered.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const duplicate = ordered.find((line, index) => line.id === ordered[index - 1]?.id)
  if (duplicate) return { status: 'held', reason: 'duplicate-line', lineId: duplicate.id }

  const breakdown: BreakdownLine[] = []
  const resolvedRates = new Map<string, Map<string, { unit: QuantityUnit; amount: bigint }>>()
  let total = ZERO
  for (const line of ordered) {
    const hold = (reason: HoldReason): GrossPayDraft => ({ status: 'held', reason, lineId: line.id })
    if (line.snapshotVersion !== snapshotVersion) return hold('snapshot-mismatch')
    if (!validId(line.component)) return hold('invalid-line')
    if (!validRef(line.source)) return hold('invalid-source')
    const identity = {
      id: line.id,
      component: line.component,
      snapshotVersion,
      source: { ref: line.source.ref, version: line.source.version },
    }
    if (line.kind === 'calculated') {
      const { quantity, rate } = line
      if (!validRef(rate)) return hold('unresolved-rate')
      const unit = requiredQuantityUnit(rate.unit)
      if (quantity == null || !Number.isSafeInteger(quantity.value) || quantity.value < 0) {
        return hold('invalid-quantity')
      }
      if (unit === undefined || quantity.unit !== unit) return hold('unit-mismatch')
      const amount = exactDecimal(rate.yen)
      if (amount === null) return hold('invalid-amount')
      const versions = resolvedRates.get(rate.ref) ?? new Map<string, { unit: QuantityUnit; amount: bigint }>()
      const prior = versions.get(rate.version)
      if (prior && (prior.unit !== unit || prior.amount !== amount)) return hold('rate-conflict')
      if (!prior) {
        versions.set(rate.version, { unit, amount })
        resolvedRates.set(rate.ref, versions)
      }
      const scaled = amount * BigInt(quantity.value) * (rate.unit === 'hour' ? ONE : SECONDS_PER_HOUR)
      total += scaled
      breakdown.push({
        ...identity,
        kind: 'calculated',
        quantity: { unit: quantity.unit, value: quantity.value },
        rate: { ref: rate.ref, version: rate.version, unit: rate.unit, yen: rate.yen },
        exactYen: exactYen(scaled),
      })
    } else if (line.kind === 'supplied') {
      if (line.amountYen === null) return hold('invalid-amount')
      const amount = exactDecimal(line.amountYen)
      if (amount === null) return hold('invalid-amount')
      const scaled = amount * SECONDS_PER_HOUR
      total += scaled
      breakdown.push({ ...identity, kind: 'supplied', amountYen: line.amountYen, exactYen: exactYen(scaled) })
    } else {
      return hold('invalid-line')
    }
  }

  return {
    status: 'draft',
    snapshotVersion,
    lines: breakdown,
    exactTotalYen: exactYen(total),
    rounding,
    roundedTotalYen: roundedYen(total, rounding),
  }
}
