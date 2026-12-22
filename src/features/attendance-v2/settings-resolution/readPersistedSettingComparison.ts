import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { readAttendanceSettingComparison, type AttendanceSettingComparisonResult } from './readAttendanceSettingComparison';
import { isAttendanceCivilDate, type AttendanceSettingRequest, type SettingValue } from './resolveAttendanceSetting';

const uuid = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const itemKey = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/);
const civilDate = z.string().refine(isAttendanceCivilDate);
const axis = z.enum(['employer-staff','employment-contract','payroll-contract','contract-and-work-condition',
  'workplace','permission-scope']);
const layer = z.enum(['organization','workplace','group','staff']);
const rank = z.number().int().nonnegative().max(2_147_483_647);
const count = z.number().int().nonnegative().max(500);
const scalar = z.union([z.string().min(1).max(256).refine(s => s.trim() === s),
  z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER), z.boolean()]);
const selector = z.strictObject({ organizationId: uuid, axis, targetId: uuid, key: itemKey, onDate: civilDate });
const selectionShape = selector.shape;
const receipt = z.strictObject({
  ...selectionShape,
  actorId: uuid, mode: z.literal('comparison'), modeVersion: version, grantVersion: version,
  headVersion: version, version, ruleVersion: uuid, contextVersion: uuid,
  coverageFrom: civilDate, coverageUntil: civilDate.nullable(), valueKind: z.enum(['integer','boolean','text']),
  allowedLayers: z.array(layer).min(1).max(4), expectedCandidates: count, expectedPriorities: count,
});
const entries = z.array(z.strictObject({
  revisionId: uuid, layer, sourceId: uuid, from: civilDate, until: civilDate.nullable(),
  local: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('inherit') }),
    z.strictObject({ kind: z.literal('set'), value: scalar }),
  ]),
})).max(500);
const priorities = z.array(z.strictObject({
  sourceId: uuid, standardRank: rank.nullable(), itemRank: rank.nullable(),
})).max(500);
const snapshot = z.strictObject({ head: receipt, entries, priorities });

export type AttendanceV2SettingComparisonSelection = Readonly<z.infer<typeof selector>>;
type Receipt = z.infer<typeof receipt>;
type ScopeResult = AttendanceSettingComparisonResult<SettingValue>;
const off = { status: 'off' } as const;
const unreadable = { status: 'unresolved', reason: 'read-failed' } as const;
const unauthorized = { status: 'unresolved', reason: 'authorization' } as const;
const stale = { status: 'unresolved', reason: 'snapshot-mismatch' } as const;

function exactHead(head: Receipt, selection: AttendanceV2SettingComparisonSelection, actorId: string) {
  return head.actorId === actorId && head.organizationId === selection.organizationId
    && head.axis === selection.axis && head.targetId === selection.targetId && head.key === selection.key
    && head.onDate === selection.onDate && head.coverageFrom <= selection.onDate
    && (head.coverageUntil === null || selection.onDate < head.coverageUntil)
    && new Set(head.allowedLayers).size === head.allowedLayers.length;
}

function sameHead(a: Receipt, b: Receipt) {
  return a.actorId === b.actorId && a.organizationId === b.organizationId
    && a.axis === b.axis && a.targetId === b.targetId && a.key === b.key && a.onDate === b.onDate
    && a.mode === b.mode && a.modeVersion === b.modeVersion && a.grantVersion === b.grantVersion
    && a.headVersion === b.headVersion && a.version === b.version && a.ruleVersion === b.ruleVersion
    && a.contextVersion === b.contextVersion && a.coverageFrom === b.coverageFrom
    && a.coverageUntil === b.coverageUntil && a.valueKind === b.valueKind
    && a.expectedCandidates === b.expectedCandidates && a.expectedPriorities === b.expectedPriorities
    && a.allowedLayers.length === b.allowedLayers.length
    && a.allowedLayers.every((value, index) => value === b.allowedLayers[index]);
}

function isItemValue(kind: Receipt['valueKind']): (value: unknown) => value is SettingValue {
  return (value): value is SettingValue => (kind === 'integer' && Number.isSafeInteger(value))
    || (kind === 'boolean' && typeof value === 'boolean')
    || (kind === 'text' && typeof value === 'string' && scalar.safeParse(value).success);
}

/**
 * Durable comparison source only; the DB independently proves exact grants.
 * Neither a stored item nor a comparison candidate can authorize another
 * operation, choose the statutory rule, or supply a formal payroll operand.
 * Use server-only output; an eventual view must project an allowed subset.
 */
export async function readPersistedAttendanceSettingComparison(
  input: AttendanceV2SettingComparisonSelection,
): Promise<ScopeResult> {
  if (!isAttendanceV2RuntimePermitted()) return off;
  try {
    const parsed = selector.safeParse(input);
    if (!parsed.success) return { status: 'unresolved', reason: 'invalid-input' };
    const selected = parsed.data;
    const args = {
      p_organization_id: selected.organizationId, p_axis: selected.axis, p_target_id: selected.targetId,
      p_item_key: selected.key, p_on_date: selected.onDate,
    };
    const actor = await getAuthedUser();
    const db = await createSessionClient();
    const initial = await db.rpc('read_attendance_v2_setting_comparison_snapshot', args);
    if (initial.error || initial.data === null) return unauthorized;
    const decoded = snapshot.safeParse(initial.data);
    if (!decoded.success) return unreadable;
    const { head, entries: stored, priorities: ranks } = decoded.data;
    if (!exactHead(head, selected, actor.id) || stored.length !== head.expectedCandidates
      || ranks.length !== head.expectedPriorities || new Set(stored.map(s => s.revisionId)).size !== stored.length
      || new Set(ranks.map(s => s.sourceId)).size !== ranks.length) return stale;

    const narrowed = {
      tenantId: selected.organizationId,
      key: selected.key, scope: { axis: selected.axis, targetId: selected.targetId },
      onDate: selected.onDate, versions: { ruleVersion: head.ruleVersion, contextVersion: head.contextVersion },
    };
    const definition: AttendanceSettingRequest<SettingValue>['definition'] = {
      axis: selected.axis, allowedLayers: head.allowedLayers, isValue: isItemValue(head.valueKind),
    };
    if (stored.some(row => row.local.kind === 'set' && !definition.isValue(row.local.value))) return stale;
    const result = await readAttendanceSettingComparison({
      mode: 'comparison', selection: narrowed, definition,
    }, async selectedRead => ({
      status: 'authorized-complete',
      selection: selectedRead,
      candidates: stored.map(row => ({
        layer: row.layer, revisionId: row.revisionId, sourceId: row.sourceId, local: row.local,
        scope: narrowed.scope, key: narrowed.key, effective: { from: row.from, until: row.until },
      })),
      groupPriorities: ranks.map(row => ({
        sourceId: row.sourceId, standard: row.standardRank,
        byItem: row.itemRank === null ? [] : [{ key: narrowed.key, rank: row.itemRank }],
      })),
    }));

    // A concurrent stop or scope/version change invalidates the whole result,
    // even if the numeric value and pointer happen to be unchanged.
    if (!isAttendanceV2RuntimePermitted()) return off;
    if ((await getAuthedUser()).id !== actor.id) return unauthorized;
    const freshDb = await createSessionClient();
    const fresh = await freshDb.rpc('read_attendance_v2_setting_comparison_head', args);
    if (fresh.error) return unauthorized;
    const reread = receipt.safeParse(fresh.data);
    return reread.success && sameHead(head, reread.data) ? result : stale;
  } catch {
    return unreadable;
  }
}
