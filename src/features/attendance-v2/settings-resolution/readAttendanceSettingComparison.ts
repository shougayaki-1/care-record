import {
  isAttendanceCivilDate,
  isAttendanceSettingDefinition,
  resolveAttendanceSetting,
  type AttendanceSettingRequest,
  type AttendanceSettingResult,
  type SettingValue,
} from './resolveAttendanceSetting';

type Request<V extends SettingValue> = AttendanceSettingRequest<V>;
export type AttendanceSettingSelection = Readonly<
  Pick<Request<SettingValue>, 'key' | 'scope' | 'onDate' | 'versions'> & { tenantId: string }
>;

export type AttendanceSettingComparisonRequest<V extends SettingValue> = Readonly<{
  // The authenticated application caller supplies this policy, not an HTTP/MCP body.
  mode?: 'comparison' | 'off';
  selection: AttendanceSettingSelection;
  definition: Request<V>['definition'];
}>;

export type AttendanceSettingSnapshot<V extends SettingValue> =
  | Readonly<{ status: 'authorization-unavailable' | 'incomplete' | 'assignment-unresolved' }>
  | Readonly<{
    status: 'authorized-complete';
    selection: AttendanceSettingSelection;
    candidates: Request<V>['candidates'];
    groupPriorities: Request<V>['groupPriorities'];
  }>;

// Implementations must use an already verified caller, enforce least-scope reads,
// and vouch for a complete, single-version result. This contract itself grants no access.
export type ScopedSettingsReader<V extends SettingValue> =
  (key: AttendanceSettingSelection) => Promise<AttendanceSettingSnapshot<V>>;

export type AttendanceSettingComparisonResult<V extends SettingValue> =
  | AttendanceSettingResult<V>
  | Readonly<{ status: 'off' }>
  | Readonly<{ status: 'unresolved'; reason: 'read-failed' | 'snapshot-mismatch' }>;

const isNonempty = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0;

function sameSelection(actual: AttendanceSettingSelection, expected: AttendanceSettingSelection): boolean {
  return actual?.tenantId === expected.tenantId
    && actual.key === expected.key
    && actual.onDate === expected.onDate
    && actual.scope?.axis === expected.scope.axis
    && actual.scope?.targetId === expected.scope.targetId
    && actual.versions?.ruleVersion === expected.versions.ruleVersion
    && actual.versions?.contextVersion === expected.versions.contextVersion;
}

// Unwired Web/MCP comparison boundary. No read in OFF/unknown state, no use of
// partial/other-scope data, and no result marked as authoritative or applied.
export async function readAttendanceSettingComparison<V extends SettingValue>(
  request: AttendanceSettingComparisonRequest<V>,
  readScopedSettings: ScopedSettingsReader<V>,
): Promise<AttendanceSettingComparisonResult<V>> {
  if (request.mode !== 'comparison') return { status: 'off' };

  const { selection, definition } = request;
  if (!isAttendanceSettingDefinition(definition) || !isNonempty(selection?.tenantId) || !isNonempty(selection.key)
      || selection.scope?.axis !== definition.axis || !isNonempty(selection.scope?.targetId)
      || typeof selection.onDate !== 'string' || !isAttendanceCivilDate(selection.onDate)
      || !isNonempty(selection.versions?.ruleVersion) || !isNonempty(selection.versions?.contextVersion)) {
    return { status: 'unresolved', reason: 'invalid-input' };
  }

  // Detach and pin what was requested before crossing the async reader boundary.
  const pinned = Object.freeze({
    tenantId: selection.tenantId,
    key: selection.key,
    onDate: selection.onDate,
    scope: Object.freeze({ axis: selection.scope.axis, targetId: selection.scope.targetId }),
    versions: Object.freeze({
      ruleVersion: selection.versions.ruleVersion,
      contextVersion: selection.versions.contextVersion,
    }),
  });

  const pinnedDefinition = Object.freeze({
    axis: definition.axis,
    allowedLayers: Object.freeze([...definition.allowedLayers]),
    isValue: definition.isValue,
  });

  let snapshot: AttendanceSettingSnapshot<V>;
  try {
    snapshot = await readScopedSettings(pinned);
  } catch {
    return { status: 'unresolved', reason: 'read-failed' };
  }

  if (snapshot?.status === 'authorization-unavailable') return { status: 'unresolved', reason: 'authorization' };
  if (snapshot?.status === 'assignment-unresolved') return { status: 'unresolved', reason: 'assignment' };
  if (snapshot?.status !== 'authorized-complete') return { status: 'unresolved', reason: 'coverage' };
  if (!sameSelection(snapshot.selection, pinned)) return { status: 'unresolved', reason: 'snapshot-mismatch' };
  if (!Array.isArray(snapshot.candidates) || !Array.isArray(snapshot.groupPriorities)) {
    return { status: 'unresolved', reason: 'invalid-input' };
  }

  // At this point the reader vouches for candidate scope and completeness; the
  // resolver still verifies item/axis/source revisions and rejects ambiguity.
  try {
    return resolveAttendanceSetting({
      key: pinned.key,
      scope: pinned.scope,
      onDate: pinned.onDate,
      versions: pinned.versions,
      definition: pinnedDefinition,
      coverage: snapshot.status,
      candidates: snapshot.candidates,
      groupPriorities: snapshot.groupPriorities,
    });
  } catch {
    return { status: 'unresolved', reason: 'invalid-input' };
  }
}
