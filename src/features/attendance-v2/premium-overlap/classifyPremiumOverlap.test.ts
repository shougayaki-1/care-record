import { describe, expect, it } from 'vitest'
import { classifyPremiumOverlap, type PremiumOverlapInput } from './classifyPremiumOverlap'

type Component = PremiumOverlapInput['components'][number]
type Matrix = NonNullable<PremiumOverlapInput['matrix']>
type Rule = Matrix['rules'][number]
const scope = {
  employerId: 'synthetic-employer', workerId: 'synthetic-worker', dutyId: 'synthetic-duty',
  payPeriodId: 'synthetic-period', snapshotVersion: 'synthetic-snapshot-v2',
  // December 13 23:00 to December 14 02:00 JST; classification is supplied, not derived from time.
  startSecond: Date.parse('2026-12-13T23:00:00+09:00') / 1000,
  endSecond: Date.parse('2026-12-14T02:00:00+09:00') / 1000,
}
const midnight = scope.startSecond + 3600
const evidence = (ref: string) => ({ ref, version: 'evidence-v1' })
const fixed = (id: string, syntheticYen: number): Component => ({
  id, kind: 'discretionary-fixed', source: evidence(`fixture-${id}`), syntheticYen,
})
const temporal = (id: string, kind: Extract<Component, { kind: 'statutory-interval' | 'discretionary-interval' }>['kind']): Component => ({
  id, kind, source: evidence(`fixture-${id}`),
})
const coexist = (left: string, right: string): Rule => ({ left, right, kind: 'coexist', source: evidence('fixture-combination') })
const max = (left: string, right: string, group: string): Rule => ({
  left, right, kind: 'max-fixed', group, source: evidence(`fixture-${group}`),
})
const segment = (id: string, startSecond: number, endSecond: number, ...componentIds: string[]) =>
  ({ id, startSecond, endSecond, source: evidence(`fixture-segment-${id}`), componentIds })

function fixture(components: readonly Component[], rules: readonly Rule[], segments: PremiumOverlapInput['segments']): PremiumOverlapInput & { matrix: Matrix; inventory: NonNullable<PremiumOverlapInput['inventory']> } {
  return {
    scope,
    expectedInventorySource: evidence('fixture-inventory'),
    inventory: {
      scope: { ...scope }, source: evidence('fixture-inventory'),
      components: structuredClone(components), segments: structuredClone(segments),
    },
    expectedMatrixRevision: 'matrix-v2',
    componentEvidence: 'complete',
    components,
    segments,
    matrix: {
      scope, revision: 'matrix-v2', approvalSource: evidence('fixture-approval'),
      catalog: components.map(({ id, kind }) => ({ id, kind })), rules,
    },
  }
}

const x11 = fixture(
  [fixed('extra-one', 100), fixed('extra-two', 200), fixed('extra-three', 300)],
  [
    max('extra-one', 'extra-two', 'approved-maximum'),
    coexist('extra-one', 'extra-three'),
    coexist('extra-two', 'extra-three'),
  ],
  [
    segment('first', scope.startSecond, midnight, 'extra-one', 'extra-three'),
    segment('second', midnight, scope.endSecond, 'extra-two', 'extra-three'),
  ],
)

describe('synthetic premium overlap for a single duty', () => {
  it('selects explicit fixed maximum and adds approved independent extra once across split intervals (X11)', () => {
    const result = classifyPremiumOverlap(x11)
    expect(result).toMatchObject({
      status: 'synthetic-breakdown',
      syntheticFixedExtrasYen: 500,
      inventorySource: evidence('fixture-inventory'),
      includedFixedIds: ['extra-three', 'extra-two'],
      maxGroups: [{ group: 'approved-maximum', included: 'extra-two', excluded: ['extra-one'] }],
    })
    if (result.status === 'held') return
    expect(result.segments.map(s => s.dutyFixedCandidateIds)).toEqual([
      ['extra-one', 'extra-three'], ['extra-three', 'extra-two'],
    ])
    expect(result.components.find(x => x.id === 'extra-one')?.source).toEqual(evidence('fixture-extra-one'))
    expect(result.appliedRules.find(x => x.kind === 'max-fixed')?.source).toEqual(evidence('fixture-approved-maximum'))
    expect(classifyPremiumOverlap({
      ...x11,
      matrix: { ...x11.matrix, rules: [...x11.matrix.rules].reverse() },
      segments: [...x11.segments].reverse(),
      components: [...x11.components].reverse(),
    })).toEqual(result)
  })

  it('leaves supplied simultaneous holiday/night markers separate without carrying holiday over midnight', () => {
    const input = fixture(
      [temporal('holiday', 'statutory-interval'), temporal('night', 'statutory-interval'), temporal('office-night', 'discretionary-interval')],
      [coexist('holiday', 'night'), coexist('night', 'office-night')],
      [
        segment('before', scope.startSecond, midnight, 'night', 'holiday'),
        segment('after', midnight, scope.endSecond, 'night', 'office-night'),
      ],
    )
    const result = classifyPremiumOverlap(input)
    expect(result).toMatchObject({
      status: 'synthetic-breakdown', syntheticFixedExtrasYen: 0,
      approvalSource: evidence('fixture-approval'),
      segments: [
        { id: 'before', statutoryIds: ['holiday', 'night'], discretionaryIntervalIds: [] },
        { id: 'after', statutoryIds: ['night'], discretionaryIntervalIds: ['office-night'] },
      ],
    })
    expect(result).not.toHaveProperty('statutoryAmount')
    expect(result).not.toHaveProperty('grossPay')
  })

  it('holds missing rules for simultaneous intervals and for whole-duty fixed extras on disjoint intervals', () => {
    expect(classifyPremiumOverlap({ ...x11, matrix: { ...x11.matrix, rules: x11.matrix.rules.slice(1) } }))
      .toEqual({ status: 'held', reason: 'missing-overlap-rule' })
    expect(classifyPremiumOverlap(fixture(
      [temporal('overtime-band', 'statutory-interval'), temporal('night', 'statutory-interval')],
      [],
      [segment('part', scope.startSecond, scope.endSecond, 'overtime-band', 'night')],
    ))).toEqual({ status: 'held', reason: 'missing-overlap-rule' })
  })

  it('does not apply a matrix with a missing approval reference, stale revision, subject, or window', () => {
    expect(classifyPremiumOverlap({ ...x11, matrix: null })).toEqual({ status: 'held', reason: 'matrix-not-pinned' })
    expect(classifyPremiumOverlap({ ...x11, matrix: { ...x11.matrix, approvalSource: evidence('') } }))
      .toEqual({ status: 'held', reason: 'matrix-not-pinned' })
    for (const patch of [
      { revision: 'matrix-older' },
      { scope: { ...scope, employerId: 'different-employer' } },
      { scope: { ...scope, workerId: 'different-worker' } },
      { scope: { ...scope, dutyId: 'different-duty' } },
      { scope: { ...scope, payPeriodId: 'different-period' } },
      { scope: { ...scope, snapshotVersion: 'old-snapshot' } },
      { scope: { ...scope, endSecond: scope.endSecond + 1 } },
    ]) {
      expect(classifyPremiumOverlap({ ...x11, matrix: { ...x11.matrix, ...patch } }))
        .toEqual({ status: 'held', reason: 'matrix-mismatch' })
    }
  })

  it('holds mixed, cyclic or incomplete maximum-group claims and never selects a statutory marker by amount', () => {
    const components = x11.components
    const segments = x11.segments
    for (const rules of [
      [max('extra-one', 'extra-two', 'A'), max('extra-one', 'extra-three', 'B'), coexist('extra-two', 'extra-three')],
      [max('extra-one', 'extra-two', 'A'), max('extra-one', 'extra-three', 'A'), coexist('extra-two', 'extra-three')],
    ]) {
      expect(classifyPremiumOverlap(fixture(components, rules, segments)))
        .toEqual({ status: 'held', reason: 'conflicting-max-rules' })
    }
    expect(classifyPremiumOverlap(fixture(
      [temporal('statutory', 'statutory-interval'), fixed('extra', 100)],
      [max('statutory', 'extra', 'not-valid')],
      [segment('part', scope.startSecond, scope.endSecond, 'statutory', 'extra')],
    ))).toEqual({ status: 'held', reason: 'invalid-matrix' })
    expect(classifyPremiumOverlap({
      ...x11,
      matrix: { ...x11.matrix, rules: [...x11.matrix.rules, coexist('extra-two', 'extra-one')] },
    })).toEqual({ status: 'held', reason: 'invalid-matrix' })
  })

  it('holds equal maximal amounts rather than arbitrarily choosing the winning evidence', () => {
    expect(classifyPremiumOverlap(fixture(
      [fixed('extra-one', 200), fixed('extra-two', 200), fixed('extra-three', 300)], x11.matrix.rules, x11.segments,
    )))
      .toEqual({ status: 'held', reason: 'unresolved-max-tie' })
  })

  it('holds overlapping, duplicate, unsupported or out-of-window intervals, but accepts exact half-open contact', () => {
    const otherId = x11.segments[1].id
    const first = x11.segments[0]
    const second = x11.segments[1]
    for (const patch of [
      { startSecond: midnight - 1 }, { startSecond: second.endSecond },
      { endSecond: scope.endSecond + 1 }, { id: first.id }, { startSecond: midnight + 0.5 },
    ]) expect(classifyPremiumOverlap({ ...x11, segments: [first, { ...second, ...patch }] }))
      .toEqual({ status: 'held', reason: 'invalid-interval' })
    expect(classifyPremiumOverlap(x11)).toMatchObject({ status: 'synthetic-breakdown', segments: [{ endSecond: midnight }, { id: otherId, startSecond: midnight }] })
  })

  it('keeps unknown scope coverage and unreferenced evidence distinct from explicit absence', () => {
    expect(classifyPremiumOverlap({ ...x11, componentEvidence: 'unknown' })).toEqual({ status: 'held', reason: 'incomplete-evidence' })
    expect(classifyPremiumOverlap({ ...x11, segments: x11.segments.slice(0, 1) })).toEqual({ status: 'held', reason: 'incomplete-evidence' })
    expect(classifyPremiumOverlap(fixture([], [], [segment('validated-empty', scope.startSecond, scope.endSecond)])))
      .toMatchObject({ status: 'synthetic-breakdown', components: [], syntheticFixedExtrasYen: 0 })
    expect(classifyPremiumOverlap({ ...x11, segments: [segment('wrong', scope.startSecond, scope.endSecond, 'unknown')] }))
      .toEqual({ status: 'held', reason: 'invalid-component' })
  })

  it('holds a stale same-duty extra rather than accepting an old amount under the same matrix', () => {
    const replaced = x11.components.map(component => component.id === 'extra-two' && component.kind === 'discretionary-fixed'
      ? { ...component, source: { ref: component.source.ref, version: 'stale-evidence' }, syntheticYen: 900 }
      : component)
    expect(classifyPremiumOverlap({ ...x11, components: replaced }))
      .toEqual({ status: 'held', reason: 'inventory-mismatch' })
  })

  it('holds same-duty values and intervals that disagree with a pinned independent inventory', () => {
    const a = x11.segments[0]
    const b = x11.segments[1]
    for (const variant of [
      { components: x11.components.map(component => component.id === 'extra-one' && component.kind === 'discretionary-fixed'
        ? { ...component, syntheticYen: 101 } : component) },
      { components: x11.components.map(component => component.id === 'extra-three'
        ? { ...component, source: evidence('different-source-ref') } : component) },
      { segments: [a, { ...b, id: 'replacement-id' }] },
      { segments: [a, { ...b, startSecond: b.startSecond + 1 }] },
      { segments: [a, { ...b, source: { ...b.source, version: 'stale-segment' } }] },
      { segments: [{ ...a, componentIds: ['extra-one'] }, b] },
    ]) {
      expect(classifyPremiumOverlap({ ...x11, ...variant })).toEqual({ status: 'held', reason: 'inventory-mismatch' })
    }
  })

  it('requires the current independent inventory reference, version, and exact scope', () => {
    expect(classifyPremiumOverlap({ ...x11, inventory: null })).toEqual({ status: 'held', reason: 'inventory-not-pinned' })
    for (const patch of [
      { source: evidence('other-inventory') },
      { source: { ...x11.inventory.source, version: 'stale-inventory' } },
      { scope: { ...scope, snapshotVersion: 'different-snapshot' } },
      { segments: [...x11.inventory.segments, x11.inventory.segments[0]] },
    ]) {
      expect(classifyPremiumOverlap({ ...x11, inventory: { ...x11.inventory, ...patch } }))
        .toEqual({ status: 'held', reason: 'inventory-mismatch' })
    }
  })

  it('holds an amount that is non-integral, negative or an unsupported exact sum, without partial amounts', () => {
    const make = (yen: number) => fixture(
      [fixed('one', Number.MAX_SAFE_INTEGER), fixed('two', yen)], [coexist('one', 'two')],
      [segment('both', scope.startSecond, scope.endSecond, 'one', 'two')],
    )
    expect(classifyPremiumOverlap(make(1))).toEqual({ status: 'held', reason: 'unsupported-total' })
    expect(classifyPremiumOverlap(make(0))).toMatchObject({ syntheticFixedExtrasYen: Number.MAX_SAFE_INTEGER })
    expect(classifyPremiumOverlap(make(0.1))).toEqual({ status: 'held', reason: 'invalid-component' })
    expect(classifyPremiumOverlap(make(-1))).toEqual({ status: 'held', reason: 'invalid-component' })
  })
})
