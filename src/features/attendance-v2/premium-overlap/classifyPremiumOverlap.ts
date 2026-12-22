type Evidence = Readonly<{ ref: string; version: string }>
type Scope = Readonly<{
  employerId: string
  workerId: string
  dutyId: string
  payPeriodId: string
  snapshotVersion: string
  startSecond: number
  endSecond: number
}>
type ComponentKind = 'statutory-interval' | 'discretionary-interval' | 'discretionary-fixed'
type ComponentIdentity = Readonly<{ id: string; source: Evidence }>
type Component = ComponentIdentity & (
  | Readonly<{ kind: 'statutory-interval' | 'discretionary-interval' }>
  | Readonly<{ kind: 'discretionary-fixed'; syntheticYen: number }>
)
type Segment = Readonly<{
  id: string
  startSecond: number
  endSecond: number
  source: Evidence
  componentIds: readonly string[]
}>
type RuleIdentity = Readonly<{
  left: string
  right: string
  source: Evidence
}>
type OverlapRule = RuleIdentity & (
  | Readonly<{ kind: 'coexist' }>
  | Readonly<{ kind: 'max-fixed'; group: string }>
)
type ApprovedMatrix = Readonly<{
  scope: Scope
  revision: string
  approvalSource: Evidence
  catalog: readonly Readonly<{ id: string; kind: ComponentKind }>[]
  rules: readonly OverlapRule[]
}>

type EvidenceInventory = Readonly<{
  scope: Scope
  source: Evidence
  components: readonly Component[]
  segments: readonly Segment[]
}>

export type PremiumOverlapInput = Readonly<{
  scope: Scope
  expectedInventorySource: Evidence
  inventory: EvidenceInventory | null
  expectedMatrixRevision: string
  matrix: ApprovedMatrix | null
  componentEvidence: 'complete' | 'unknown'
  components: readonly Component[]
  segments: readonly Segment[]
}>

type HoldReason =
  | 'invalid-scope'
  | 'matrix-not-pinned'
  | 'matrix-mismatch'
  | 'inventory-not-pinned'
  | 'inventory-mismatch'
  | 'invalid-matrix'
  | 'incomplete-evidence'
  | 'invalid-component'
  | 'invalid-interval'
  | 'missing-overlap-rule'
  | 'conflicting-max-rules'
  | 'unresolved-max-tie'
  | 'unsupported-total'
type Result =
  | Readonly<{ status: 'held'; reason: HoldReason }>
  | Readonly<{
    status: 'synthetic-breakdown'
    scope: Scope
    matrixRevision: string
    inventorySource: Evidence
    approvalSource: Evidence
    components: readonly Component[]
    segments: readonly (Omit<Segment, 'componentIds'> & Readonly<{
      statutoryIds: readonly string[]
      discretionaryIntervalIds: readonly string[]
      dutyFixedCandidateIds: readonly string[]
    }>)[]
    appliedRules: readonly OverlapRule[]
    includedFixedIds: readonly string[]
    maxGroups: readonly Readonly<{ group: string; included: string; excluded: readonly string[] }>[]
    syntheticFixedExtrasYen: number
  }>

const held = (reason: HoldReason): Result => ({ status: 'held', reason })
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
const validEvidence = (value: Evidence): boolean => value != null && validId(value.ref) && validId(value.version)
const sameEvidence = (a: Evidence, b: Evidence): boolean => a?.ref === b?.ref && a?.version === b?.version
const copyEvidence = (value: Evidence): Evidence => ({ ref: value.ref, version: value.version })
const validInteger = (value: number): boolean => Number.isSafeInteger(value) && value >= 0
const allowedKind = (kind: ComponentKind): boolean =>
  kind === 'statutory-interval' || kind === 'discretionary-interval' || kind === 'discretionary-fixed'
const byId = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
const pairKey = (a: string, b: string): string => JSON.stringify([a, b].sort(byId))

function validScope(scope: Scope): boolean {
  return scope != null && [scope.employerId, scope.workerId, scope.dutyId, scope.payPeriodId, scope.snapshotVersion].every(validId)
    && validInteger(scope.startSecond) && validInteger(scope.endSecond) && scope.startSecond < scope.endSecond
}

function sameScope(a: Scope, b: Scope): boolean {
  return a.employerId === b.employerId && a.workerId === b.workerId && a.dutyId === b.dutyId
    && a.payPeriodId === b.payPeriodId && a.snapshotVersion === b.snapshotVersion
    && a.startSecond === b.startSecond && a.endSecond === b.endSecond
}

function matchesInventory(
  inventory: EvidenceInventory,
  components: readonly Component[],
  segments: readonly Segment[],
): boolean {
  if (!Array.isArray(inventory.components) || !Array.isArray(inventory.segments)
    || inventory.components.length !== components.length || inventory.segments.length !== segments.length) return false

  const expectedComponents = new Map<string, Component>()
  for (const evidence of inventory.components) {
    if (evidence == null || expectedComponents.has(evidence.id)) return false
    expectedComponents.set(evidence.id, evidence)
  }
  for (const component of components) {
    const expected = expectedComponents.get(component.id)
    if (!expected || expected.kind !== component.kind || !sameEvidence(expected.source, component.source)) return false
    if (component.kind === 'discretionary-fixed'
      && (expected.kind !== 'discretionary-fixed' || expected.syntheticYen !== component.syntheticYen)) return false
  }

  const expectedSegments = new Map<string, Segment>()
  for (const evidence of inventory.segments) {
    if (evidence == null || expectedSegments.has(evidence.id)) return false
    expectedSegments.set(evidence.id, evidence)
  }
  for (const segment of segments) {
    const expected = expectedSegments.get(segment.id)
    if (!expected || expected.startSecond !== segment.startSecond || expected.endSecond !== segment.endSecond
      || !sameEvidence(expected.source, segment.source) || !Array.isArray(expected.componentIds)
      || expected.componentIds.length !== segment.componentIds.length) return false
    const expectedIds = [...expected.componentIds].sort(byId)
    const actualIds = [...segment.componentIds].sort(byId)
    if (expectedIds.some((id, index) => id !== actualIds[index])) return false
  }
  return true
}

/**
 * Unwired reconciliation for one supplied duty, within a pinned calculation window.
 * Timestamp seconds and component categories arrive already normalized. Gaps can be
 * valid; label assignment/completeness, approval provenance and any statutory
 * judgment remain with a trusted producer, not this typed calculator.
 * An independently loaded current inventory and its expected pin must come from
 * the trusted read side, not be derived from the candidate being compared. Shape
 * and pin equality alone do not establish that upstream authority or freshness.
 * Temporal pairs need rules on simultaneous segments. A fixed extra can affect the
 * whole duty, so every pair involving one also needs a rule across separate segments.
 * Only explicitly approved maximum groups of synthetic fixed extras are collapsed.
 */
export function classifyPremiumOverlap(input: PremiumOverlapInput): Result {
  const { scope, matrix, inventory } = input
  if (!validScope(scope)) return held('invalid-scope')
  if (matrix == null || !validId(input.expectedMatrixRevision) || !validId(matrix.revision)
    || !validEvidence(matrix.approvalSource) || !validScope(matrix.scope)) return held('matrix-not-pinned')
  if (matrix.revision !== input.expectedMatrixRevision || !sameScope(scope, matrix.scope)) return held('matrix-mismatch')
  if (inventory == null || !validEvidence(input.expectedInventorySource)
    || !validEvidence(inventory.source) || !validScope(inventory.scope)) return held('inventory-not-pinned')
  if (!sameScope(scope, inventory.scope) || !sameEvidence(input.expectedInventorySource, inventory.source)) {
    return held('inventory-mismatch')
  }
  if (!Array.isArray(matrix.catalog) || !Array.isArray(matrix.rules)) return held('invalid-matrix')
  if (input.componentEvidence !== 'complete' || !Array.isArray(input.segments) || input.segments.length === 0
    || !Array.isArray(input.components)) return held('incomplete-evidence')

  const catalog = new Map<string, ComponentKind>()
  for (const item of matrix.catalog) {
    if (item == null || !validId(item.id) || !allowedKind(item.kind) || catalog.has(item.id)) return held('invalid-matrix')
    catalog.set(item.id, item.kind)
  }
  const rules = new Map<string, OverlapRule>()
  for (const rule of matrix.rules) {
    if (rule == null) return held('invalid-matrix')
    const left = catalog.get(rule.left)
    const right = catalog.get(rule.right)
    if (!left || !right || rule.left === rule.right || !validEvidence(rule.source)) return held('invalid-matrix')
    if (rule.kind !== 'coexist' && (rule.kind !== 'max-fixed' || !validId(rule.group)
      || left !== 'discretionary-fixed' || right !== 'discretionary-fixed')) return held('invalid-matrix')
    const key = pairKey(rule.left, rule.right)
    if (rules.has(key)) return held('invalid-matrix')
    rules.set(key, rule)
  }

  const byComponent = new Map<string, Component>()
  for (const component of input.components) {
    if (component == null || !validId(component.id) || !allowedKind(component.kind) || catalog.get(component.id) !== component.kind
      || !validEvidence(component.source) || byComponent.has(component.id)
      || (component.kind === 'discretionary-fixed' && !validInteger(component.syntheticYen))) return held('invalid-component')
    byComponent.set(component.id, component)
  }
  const components = [...byComponent.values()].sort((a, b) => byId(a.id, b.id))
  const fixed = components.filter((component) => component.kind === 'discretionary-fixed')
  const segmentIds = new Set<string>()
  const encountered = new Set<string>()
  const requiredRules = new Set<string>()
  const classified: Extract<Result, { status: 'synthetic-breakdown' }>['segments'][number][] = []
  let previousEnd = scope.startSecond
  const orderedSegments: Segment[] = [...input.segments]
  if (orderedSegments.some(segment => segment == null || !Array.isArray(segment.componentIds))) return held('invalid-interval')
  orderedSegments.sort((a, b) => a.startSecond - b.startSecond || byId(a.id, b.id))
  for (const segment of orderedSegments) {
    if (!validId(segment.id) || segmentIds.has(segment.id) || !validEvidence(segment.source)
      || !validInteger(segment.startSecond) || !validInteger(segment.endSecond)
      || segment.startSecond < previousEnd || segment.startSecond >= segment.endSecond
      || segment.endSecond > scope.endSecond) return held('invalid-interval')
    segmentIds.add(segment.id)
    previousEnd = segment.endSecond
    const ids = [...segment.componentIds].sort(byId)
    const statutoryIds: string[] = []
    const discretionaryIntervalIds: string[] = []
    const dutyFixedCandidateIds: string[] = []
    for (let index = 0; index < ids.length; index++) {
      const id = ids[index]
      const seen = byComponent.get(id)
      if (!seen || id === ids[index - 1]) return held('invalid-component')
      encountered.add(id)
      if (seen.kind === 'statutory-interval') statutoryIds.push(id)
      else if (seen.kind === 'discretionary-interval') discretionaryIntervalIds.push(id)
      else dutyFixedCandidateIds.push(id)
      for (const other of ids.slice(index + 1)) requiredRules.add(pairKey(id, other))
    }
    classified.push({
      id: segment.id, startSecond: segment.startSecond, endSecond: segment.endSecond,
      source: copyEvidence(segment.source), statutoryIds, discretionaryIntervalIds, dutyFixedCandidateIds,
    })
  }
  if (encountered.size !== components.length) return held('incomplete-evidence')
  if (!matchesInventory(inventory, components, orderedSegments)) return held('inventory-mismatch')
  for (const component of fixed) {
    for (const other of components) if (component.id !== other.id) requiredRules.add(pairKey(component.id, other.id))
  }

  const activeRules: OverlapRule[] = []
  const assignedGroup = new Map<string, string>()
  for (const key of [...requiredRules].sort(byId)) {
    const rule = rules.get(key)
    if (!rule) return held('missing-overlap-rule')
    activeRules.push(rule)
    if (rule.kind !== 'max-fixed') continue
    for (const id of [rule.left, rule.right]) {
      const previous = assignedGroup.get(id)
      if (previous !== undefined && previous !== rule.group) return held('conflicting-max-rules')
      assignedGroup.set(id, rule.group)
    }
  }
  // All members of an active maximum group must be mutually exclusive.
  for (const rule of activeRules) {
    const group = assignedGroup.get(rule.left)
    if (rule.kind === 'coexist' && group !== undefined && group === assignedGroup.get(rule.right)) {
      return held('conflicting-max-rules')
    }
  }

  const maxGroups: Extract<Result, { status: 'synthetic-breakdown' }>['maxGroups'][number][] = []
  const grouped = new Map<string, typeof fixed>()
  const included = new Set<string>()
  for (const component of fixed) {
    const group = assignedGroup.get(component.id)
    if (group === undefined) included.add(component.id)
    else {
      const members = grouped.get(group) ?? []
      members.push(component)
      grouped.set(group, members)
    }
  }
  for (const [group, members] of [...grouped].sort(([a], [b]) => byId(a, b))) {
    const maximum = members.reduce((highest, member) => Math.max(highest, member.syntheticYen), 0)
    const winners = members.filter(member => member.syntheticYen === maximum)
    if (winners.length !== 1) return held('unresolved-max-tie')
    const winner = winners[0]
    included.add(winner.id)
    maxGroups.push({ group, included: winner.id, excluded: members.filter(x => x !== winner).map(x => x.id) })
  }
  let fixedTotal = 0
  for (const component of fixed) {
    if (included.has(component.id)) fixedTotal += component.syntheticYen
    if (!validInteger(fixedTotal)) return held('unsupported-total')
  }
  return {
    status: 'synthetic-breakdown',
    scope: {
      employerId: scope.employerId, workerId: scope.workerId, dutyId: scope.dutyId, payPeriodId: scope.payPeriodId,
      snapshotVersion: scope.snapshotVersion, startSecond: scope.startSecond, endSecond: scope.endSecond,
    },
    matrixRevision: matrix.revision,
    inventorySource: copyEvidence(inventory.source),
    approvalSource: copyEvidence(matrix.approvalSource),
    components: components.map(component => {
      const identity = { id: component.id, source: copyEvidence(component.source) }
      return component.kind === 'discretionary-fixed'
        ? { ...identity, kind: component.kind, syntheticYen: component.syntheticYen }
        : { ...identity, kind: component.kind }
    }),
    segments: classified,
    appliedRules: activeRules.map(rule => {
      const identity = { left: rule.left, right: rule.right, source: copyEvidence(rule.source) }
      return rule.kind === 'max-fixed' ? { ...identity, kind: rule.kind, group: rule.group } : { ...identity, kind: rule.kind }
    }),
    includedFixedIds: [...included].sort(byId),
    maxGroups,
    syntheticFixedExtrasYen: fixedTotal,
  }
}
