// Effective-dated comparison only. This domain helper does not authorize reads
// or apply an organization’s settings.
const layers = ['staff', 'group', 'workplace', 'organization'] as const;

type Layer = typeof layers[number];
const axes = [
  'employer-staff',
  'employment-contract',
  'payroll-contract',
  'contract-and-work-condition',
  'workplace',
  'permission-scope',
] as const;
type Axis = typeof axes[number];
export type SettingValue = string | number | boolean;

type Scope = Readonly<{ axis: Axis; targetId: string }>;
type Versions = Readonly<{ ruleVersion: string; contextVersion: string }>;
type Period = Readonly<{ from: string; until: string | null }>;
type Origin = Readonly<{
  layer: Layer;
  sourceId: string;
  revisionId: string;
  effective: Period;
}>;

type Candidate<V extends SettingValue> = Origin & Readonly<{
  scope: Scope;
  key: string;
  local: { kind: 'set'; value: V } | { kind: 'inherit' };
}>;

type GroupPriority = Readonly<{
  sourceId: string;
  standard: number | null;
  byItem?: readonly Readonly<{ key: string; rank: number }>[];
}>;

type Resolved<V extends SettingValue> = Readonly<{
  status: 'comparison-only';
  value: V;
  origins: readonly Origin[];
  versions: Versions;
}>;

type UnresolvedReason =
  | 'authorization'
  | 'coverage'
  | 'assignment'
  | 'invalid-input'
  | 'overlapping-versions'
  | 'group-priority'
  | 'group-conflict'
  | 'unset';

export type AttendanceSettingRequest<V extends SettingValue> = Readonly<{
  key: string;
  scope: Scope;
  // This is a civil date selected by the caller's item policy. This resolver
  // never chooses the official date for a shift spanning days or pay periods.
  onDate: string;
  versions: Versions;
  definition: Readonly<{
    axis: Axis;
    allowedLayers: readonly Layer[];
    isValue: (value: unknown) => value is V;
  }>;
  // The fixture states what was already verified. These flags never grant
  // authorization, and missing scope/coverage is not an absent preference.
  coverage: 'authorized-complete' | 'authorization-unavailable' | 'incomplete' | 'assignment-unresolved';
  candidates: readonly Candidate<V>[];
  // Applies within the group layer; smaller integers have higher priority.
  groupPriorities: readonly GroupPriority[];
}>;

export function isAttendanceSettingDefinition<V extends SettingValue>(
  definition: AttendanceSettingRequest<V>['definition'],
): boolean {
  return !!definition && axes.includes(definition.axis)
    && Array.isArray(definition.allowedLayers) && definition.allowedLayers.length > 0
    && definition.allowedLayers.every(layer => layers.includes(layer))
    && typeof definition.isValue === 'function';
}

export type AttendanceSettingResult<V extends SettingValue> =
  | Resolved<V>
  | Readonly<{ status: 'unresolved'; reason: UnresolvedReason }>;

const unresolved = (reason: UnresolvedReason): AttendanceSettingResult<never> =>
  ({ status: 'unresolved', reason });

const isNonempty = (value: string) => typeof value === 'string' && value.trim().length > 0;

export function isAttendanceCivilDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const timestamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function isValidPeriod({ from, until }: Period): boolean {
  return isAttendanceCivilDate(from) && (until === null || (isAttendanceCivilDate(until) && until > from));
}

function includesDate({ from, until }: Period, date: string): boolean {
  return from <= date && (until === null || date < until);
}

const isRank = (n: number) => Number.isSafeInteger(n) && n >= 0;
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

type ExplicitCandidate<V extends SettingValue> = Candidate<V> & { local: { kind: 'set'; value: V } };
const isExplicit = <V extends SettingValue>(candidate: Candidate<V>): candidate is ExplicitCandidate<V> =>
  candidate.local.kind === 'set';

function resolveGroup<V extends SettingValue>(
  key: string,
  explicit: readonly ExplicitCandidate<V>[],
  priorities: readonly GroupPriority[],
): readonly ExplicitCandidate<V>[] | UnresolvedReason {
  if (explicit.length < 2) return explicit;
  const ranked = explicit.map(candidate => {
    const rows = priorities.filter(entry => entry.sourceId === candidate.sourceId);
    if (rows.length > 1) return { candidate, rank: undefined, malformed: true };
    const row = rows[0];
    if (!row) return { candidate, rank: null, malformed: false };
    const overrides = row.byItem?.filter(entry => entry.key === key) ?? [];
    if (overrides.length > 1) return { candidate, rank: undefined, malformed: true };
    const rank = overrides.length ? overrides[0].rank : row.standard;
    return { candidate, rank, malformed: rank !== null && !isRank(rank) };
  });
  if (ranked.some(entry => entry.malformed)) return 'invalid-input';

  // A missing priority cannot select different values. Equal values need no
  // tie breaker; preserve all matching origins instead of inventing a winner.
  const commonValue = explicit.every(row => row.local.value === explicit[0].local.value);
  const ranks = ranked.flatMap(entry => entry.rank == null ? [] : [entry.rank]);
  if (ranks.length !== ranked.length) return commonValue ? explicit : 'group-priority';
  const bestRank = Math.min(...ranks);
  const best = ranked.filter(entry => entry.rank === bestRank).map(entry => entry.candidate);
  return best.every(row => row.local.value === best[0].local.value) ? best : 'group-conflict';
}

export function resolveAttendanceSetting<V extends SettingValue>(
  request: AttendanceSettingRequest<V>,
): AttendanceSettingResult<V> {
  const { coverage, scope, definition, key, onDate, versions } = request;
  if (coverage === 'authorization-unavailable') return unresolved('authorization');
  if (coverage === 'assignment-unresolved') return unresolved('assignment');
  if (coverage !== 'authorized-complete') return unresolved('coverage');
  if (!isAttendanceSettingDefinition(definition) || !isNonempty(scope.targetId)
      || scope.axis !== definition.axis || !isNonempty(key)
      || !isAttendanceCivilDate(onDate) || !isNonempty(versions.ruleVersion) || !isNonempty(versions.contextVersion)) {
    return unresolved('invalid-input');
  }

  const active = new Map<Layer, Candidate<V>[]>();
  const activeSources = new Map<Layer, Set<string>>();
  for (const candidate of request.candidates) {
    if (candidate.key !== key || candidate.scope.axis !== scope.axis
        || candidate.scope.targetId !== scope.targetId
        || !definition.allowedLayers.includes(candidate.layer) || !isValidPeriod(candidate.effective)
        || !isNonempty(candidate.sourceId) || !isNonempty(candidate.revisionId)) {
      return unresolved('invalid-input');
    }
    if (!includesDate(candidate.effective, onDate)) continue;
    const sourceIds = activeSources.get(candidate.layer) ?? new Set<string>();
    if (sourceIds.has(candidate.sourceId) || (candidate.layer !== 'group' && sourceIds.size > 0)) {
      return unresolved('overlapping-versions');
    }
    sourceIds.add(candidate.sourceId);
    activeSources.set(candidate.layer, sourceIds);
    const level = active.get(candidate.layer) ?? [];
    if (candidate.local.kind === 'set') {
      if ((typeof candidate.local.value === 'number' && !Number.isFinite(candidate.local.value))
          || !definition.isValue(candidate.local.value)) return unresolved('invalid-input');
    } else if (candidate.local.kind !== 'inherit') return unresolved('invalid-input');
    level.push(candidate);
    active.set(candidate.layer, level);
  }

  for (const layer of layers) {
    const explicit = active.get(layer)?.filter(isExplicit) ?? [];
    if (!explicit.length) continue;
    const winners = layer === 'group' ? resolveGroup(key, explicit, request.groupPriorities) : explicit;
    if (typeof winners === 'string') return unresolved(winners);
    const origins = winners.map(({ sourceId, revisionId, effective }) => ({
      layer,
      sourceId,
      revisionId,
      effective: { from: effective.from, until: effective.until },
    })).sort((a, b) => compareText(a.sourceId, b.sourceId));
    return {
      status: 'comparison-only',
      value: winners[0].local.value,
      origins,
      versions: { ruleVersion: versions.ruleVersion, contextVersion: versions.contextVersion },
    };
  }
  return unresolved('unset');
}
