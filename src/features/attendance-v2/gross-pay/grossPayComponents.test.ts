import { describe, expect, it } from 'vitest'
import { computeGrossPayDraft, type GrossPayComponentInput } from './grossPayComponents'

type Calculated = Extract<GrossPayComponentInput, { kind: 'calculated' }>
type ResolvedCalculation = Calculated & { quantity: NonNullable<Calculated['quantity']>; rate: NonNullable<Calculated['rate']> }
type Supplied = Extract<GrossPayComponentInput, { kind: 'supplied' }>

function calculated(
  id: string,
  yen: string,
  rateUnit: NonNullable<Calculated['rate']>['unit'],
  quantityUnit: NonNullable<Calculated['quantity']>['unit'],
  value: number,
): ResolvedCalculation {
  return {
    id,
    component: id,
    kind: 'calculated',
    snapshotVersion: 'synthetic-worker-period-v1',
    source: { ref: `synthetic-fact-${id}`, version: 'fact-v1' },
    rate: { ref: `synthetic-rule-${id}`, version: 'rate-v7', unit: rateUnit, yen },
    quantity: { unit: quantityUnit, value },
  }
}

function supplied(id: string, amountYen: string | null): Supplied {
  return {
    id,
    component: id,
    kind: 'supplied',
    snapshotVersion: 'synthetic-worker-period-v1',
    source: { ref: `synthetic-external-${id}`, version: 'external-v3' },
    amountYen,
  }
}

function evaluate(lines: readonly GrossPayComponentInput[], rounding: Parameters<typeof computeGrossPayDraft>[0]['rounding'] = 'none') {
  return computeGrossPayDraft({ snapshotVersion: 'synthetic-worker-period-v1', lines, rounding })
}

describe('unconnected gross-pay draft components', () => {
  it('adds X10 without conflating rate-calculated and externally supplied amounts', () => {
    const fixtures = [
      calculated('01-base', '220000', 'month', 'month', 1),
      supplied('02-qualification', '10000'),
      calculated('03-visits', '200', 'visit', 'visit', 85),
      supplied('04-overtime', '18750'),
      calculated('05-night', '8000', 'shift', 'shift', 4),
      supplied('06-travel', '8400'),
    ]
    const result = evaluate(fixtures)
    expect(result.status).toBe('draft')
    if (result.status !== 'draft') return
    expect(result.exactTotalYen).toEqual({ numerator: '306150', denominator: '1' })
    expect(result.roundedTotalYen).toBeNull()
    expect(result.lines.map(line => [line.kind, line.exactYen.numerator, line.exactYen.denominator])).toEqual([
      ['calculated', '220000', '1'],
      ['supplied', '10000', '1'],
      ['calculated', '17000', '1'],
      ['supplied', '18750', '1'],
      ['calculated', '32000', '1'],
      ['supplied', '8400', '1'],
    ])
    expect(result.lines[2]).toMatchObject({
      source: { ref: 'synthetic-fact-03-visits', version: 'fact-v1' },
      rate: { ref: 'synthetic-rule-03-visits', version: 'rate-v7', unit: 'visit', yen: '200' },
      quantity: { unit: 'visit', value: 85 },
    })
    expect(result.lines[3]).toMatchObject({
      source: { ref: 'synthetic-external-04-overtime', version: 'external-v3' },
      amountYen: '18750',
    })
    expect(result.lines[3]).not.toHaveProperty('rate')
    expect(evaluate(fixtures.toReversed())).toEqual(result)
  })

  it('preserves 30 seconds and fractional yen, rounding only the explicit total', () => {
    const lines = [
      calculated('half-minute-a', '75', 'hour', 'second', 30),
      calculated('half-minute-b', '75', 'hour', 'second', 30),
      calculated('day', '0.25', 'day', 'day', 1),
    ]
    const result = evaluate(lines, 'floor')
    expect(result).toMatchObject({
      status: 'draft',
      exactTotalYen: { numerator: '3', denominator: '2' },
      roundedTotalYen: '1',
    })
    if (result.status !== 'draft') return
    expect(result.lines.map(line => line.exactYen)).toEqual([
      { numerator: '1', denominator: '4' },
      { numerator: '5', denominator: '8' },
      { numerator: '5', denominator: '8' },
    ])
    expect(evaluate(lines, 'half-up')).toMatchObject({ roundedTotalYen: '2', exactTotalYen: result.exactTotalYen })
    expect(evaluate(lines, 'ceiling')).toMatchObject({ roundedTotalYen: '2' })
    expect(evaluate(lines)).toMatchObject({ roundedTotalYen: null })
    expect(evaluate([supplied('just-below-tie', '1.499999999999999999')], 'half-up')).toMatchObject({
      roundedTotalYen: '1',
      exactTotalYen: { numerator: '1499999999999999999', denominator: '1000000000000000000' },
    })
  })

  it('retains complete pinned old-rule evidence, without re-evaluating it with a later rate', () => {
    const old = calculated('hour', '1000.5', 'hour', 'second', 3600)
    const candidate = {
      ...old,
      snapshotVersion: 'synthetic-worker-period-v2',
      rate: { ref: 'synthetic-rule-hour', version: 'rate-v8', unit: 'hour' as const, yen: '1600' },
    }
    const prior = evaluate([old])
    expect(computeGrossPayDraft({
      snapshotVersion: candidate.snapshotVersion,
      lines: [candidate],
      rounding: 'none',
    })).toMatchObject({ exactTotalYen: { numerator: '1600', denominator: '1' } })
    expect(prior).toMatchObject({
      status: 'draft',
      lines: [{
        snapshotVersion: old.snapshotVersion,
        rate: { ref: 'synthetic-rule-hour', version: 'rate-v7', yen: '1000.5' },
      }],
      exactTotalYen: { numerator: '2001', denominator: '2' },
    })
    expect(evaluate([old, { ...candidate, id: 'another' }])).toEqual({
      status: 'held', reason: 'snapshot-mismatch', lineId: 'another',
    })
    expect(evaluate([old])).toEqual(prior)
  })

  it('distinguishes missing inputs and decisions from a pinned explicit zero', () => {
    const line = calculated('known', '0', 'visit', 'visit', 1)
    expect(evaluate([line], 'ceiling')).toMatchObject({
      status: 'draft',
      exactTotalYen: { numerator: '0', denominator: '1' },
      roundedTotalYen: '0',
    })
    expect(evaluate([])).toEqual({ status: 'held', reason: 'missing-lines' })
    expect(evaluate([{ ...line, rate: null }])).toMatchObject({ status: 'held', reason: 'unresolved-rate' })
    expect(evaluate([{ ...line, quantity: null }])).toMatchObject({ status: 'held', reason: 'invalid-quantity' })
    expect(evaluate([{ ...line, source: { ref: 'known', version: '' } }])).toMatchObject({ status: 'held', reason: 'invalid-source' })
    expect(evaluate([supplied('unknown', null)])).toMatchObject({ status: 'held', reason: 'invalid-amount' })
  })

  it('holds duplicate lines and rate/quantity unit mismatches without returning a partial total', () => {
    const line = calculated('line', '1000', 'hour', 'second', 3600)
    expect(evaluate([line, supplied('line', '150')])).toEqual({
      status: 'held', reason: 'duplicate-line', lineId: 'line',
    })
    expect(evaluate([line, calculated('mismatch', '50', 'day', 'visit', 2)])).toEqual({
      status: 'held', reason: 'unit-mismatch', lineId: 'mismatch',
    })
  })

  it('holds if a resolved rate ref and version identify different exact amounts', () => {
    const first = calculated('first', '10', 'visit', 'visit', 1)
    const second = {
      ...calculated('second', '10.000000000000000001', 'visit', 'visit', 1),
      rate: { ...first.rate, yen: '10.000000000000000001' },
    }
    const expected = { status: 'held', reason: 'rate-conflict', lineId: 'second' }
    expect(evaluate([first, second])).toEqual(expected)
    expect(evaluate([second, first])).toEqual(expected)
  })

  it('holds if a resolved rate ref and version are reused for a different unit', () => {
    const first = calculated('first', '10', 'visit', 'visit', 1)
    const second = {
      ...calculated('second', '10', 'hour', 'second', 3600),
      rate: { ...first.rate, unit: 'hour' as const },
    }
    expect(evaluate([first, second])).toEqual({ status: 'held', reason: 'rate-conflict', lineId: 'second' })
  })

  it('allows equivalent decimal encodings and keeps unrelated refs or versions independent', () => {
    const first = calculated('first', '10', 'visit', 'visit', 1)
    const second = {
      ...calculated('second', '10.000', 'visit', 'visit', 2),
      rate: { ...first.rate, yen: '10.000' },
    }
    const nextVersion = {
      ...calculated('third', '20', 'visit', 'visit', 1),
      rate: { ...first.rate, version: 'rate-v8', yen: '20' },
    }
    const differentRate = calculated('fourth', '35', 'hour', 'second', 3600)
    expect(evaluate([first, second, nextVersion, differentRate])).toMatchObject({
      status: 'draft', exactTotalYen: { numerator: '85', denominator: '1' },
    })
  })

  it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid quantity %s', (value) => {
    expect(evaluate([calculated('invalid', '1', 'hour', 'second', value)])).toMatchObject({
      status: 'held', reason: 'invalid-quantity',
    })
  })

  it.each(['', '1e2', '-1', 'NaN', '1\n', '1.0000000000000000001', '9007199254740991000'])(
    'rejects a malformed or unsupported exact decimal (%j) rather than rounding it',
    (value) => {
      expect(evaluate([supplied('supplied', value)])).toMatchObject({ status: 'held', reason: 'invalid-amount' })
      expect(evaluate([calculated('calculated', value, 'visit', 'visit', 1)])).toMatchObject({
        status: 'held', reason: 'invalid-amount',
      })
    },
  )

  it('computes exact amounts beyond Number precision without serializing a BigInt', () => {
    const result = evaluate([calculated('large', '100000000000000001.000000000000000001', 'visit', 'visit', 2)], 'floor')
    expect(result).toMatchObject({
      exactTotalYen: { numerator: '100000000000000001000000000000000001', denominator: '500000000000000000' },
      roundedTotalYen: '200000000000000002',
    })
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
  })
})
