import 'server-only';

import {
  readAttendanceSettingComparison,
  type AttendanceSettingComparisonRequest,
  type AttendanceSettingSelection,
  type ScopedSettingsReader,
} from '../settings-resolution/readAttendanceSettingComparison';
import { isAttendanceCivilDate } from '../settings-resolution/resolveAttendanceSetting';
import type { AttendanceRestComparisonPolicy } from './readAttendanceRestComparison';

type Definition = AttendanceSettingComparisonRequest<number>['definition'];
export type RestSettingTarget = Readonly<{
  tenantId: string;
  organizationId: string;
  employerId: string;
  staffId: string;
  dateJst: string;
  ruleRevision: string;
}>;
type Origin = Readonly<{
  layer: Definition['allowedLayers'][number];
  sourceId: string;
  revisionId: string;
  effective: Readonly<{ from: string; until: string | null }>;
}>;
type ApprovedBinding = Readonly<{
  target: RestSettingTarget;
  // The setting authority, not this bridge, decides whether the scoped setting
  // is the approved V2 rest policy and which axis/layers may supply it.
  purpose: 'approved-v2-rest-minutes';
  setting: AttendanceSettingSelection;
  settingGrantEpoch: number;
  approvalRevision: string;
  approvedMinimumRestMinutes: number;
  allowedLayers: Definition['allowedLayers'];
  fromDateJst: string;
  untilDateJstExclusive: string;
  approvedOrigins: readonly Origin[];
}>;
export type ApprovedRestSettingPorts = Readonly<{
  // Same canonical server runtime switch as the rest comparison reader.
  isRuntimePermitted: () => boolean;
  readApprovedBinding: (target: RestSettingTarget) => Promise<ApprovedBinding | null>;
  // Independent #284 setting-specific approval/scope must be checked for these
  // consequences. A general #283 comparison grant or old V1 settings do not suffice.
  readScopedSettings: ScopedSettingsReader<number>;
}>;

const scopeFields = ['tenantId', 'organizationId', 'employerId', 'staffId', 'dateJst', 'ruleRevision'] as const;
const key = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256
  && value === value.trim();
const wholeRestMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 7 * 24 * 60;

/** Exact winning origins are compared without exposing them or rounding their settings. */
function originPins(origins: readonly Origin[], binding: ApprovedBinding): readonly string[] | null {
  if (!Array.isArray(origins) || origins.length === 0 || origins.length > 16) return null;
  const tokens = new Set<string>();
  for (const origin of origins) {
    if (!origin || !binding.allowedLayers.includes(origin.layer) || !key(origin.sourceId) || !key(origin.revisionId)
      || !isAttendanceCivilDate(origin.effective?.from) || origin.effective.from > binding.fromDateJst
      || (origin.effective.until !== null && (!isAttendanceCivilDate(origin.effective.until)
        || origin.effective.until < binding.untilDateJstExclusive))) return null;
    const signature = JSON.stringify([origin.layer, origin.sourceId, origin.revisionId, origin.effective.from, origin.effective.until]);
    if (tokens.has(signature)) return null;
    tokens.add(signature);
  }
  return [...tokens].sort();
}

function approvalPins(binding: ApprovedBinding, target: RestSettingTarget): readonly unknown[] | null {
  if (!binding || binding.purpose !== 'approved-v2-rest-minutes'
    || !scopeFields.every(field => binding.target?.[field] === target[field])
    || !Number.isSafeInteger(binding.settingGrantEpoch) || binding.settingGrantEpoch < 1 || !key(binding.approvalRevision)
    || !wholeRestMinutes(binding.approvedMinimumRestMinutes)
    || !Array.isArray(binding.allowedLayers) || binding.allowedLayers.length === 0
    || new Set(binding.allowedLayers).size !== binding.allowedLayers.length
    || !isAttendanceCivilDate(binding.fromDateJst) || !isAttendanceCivilDate(binding.untilDateJstExclusive)
    || binding.fromDateJst > target.dateJst || binding.untilDateJstExclusive <= target.dateJst
    || binding.setting?.tenantId !== target.tenantId || binding.setting.onDate !== target.dateJst
    || binding.setting.versions?.ruleVersion !== target.ruleRevision || !key(binding.setting.versions.contextVersion)
    || !key(binding.setting.key) || !key(binding.setting.scope?.targetId)) return null;
  const origins = originPins(binding.approvedOrigins, binding);
  if (!origins) return null;
  return [
    binding.settingGrantEpoch, binding.approvalRevision, binding.approvedMinimumRestMinutes,
    binding.fromDateJst, binding.untilDateJstExclusive,
    binding.setting.key, binding.setting.scope.axis, binding.setting.scope.targetId, binding.setting.versions.contextVersion,
    [...binding.allowedLayers].sort(), origins,
  ];
}

/**
 * Bind the #284 comparison read to an independently approved and current
 * setting before the management-only #300 reader can use it. The contract
 * requires non-reused grant/approval versions; no concrete provider exists yet.
 */
export async function readApprovedRestComparisonPolicy(input: RestSettingTarget,
  ports?: ApprovedRestSettingPorts): Promise<AttendanceRestComparisonPolicy | null> {
  if (!ports) return null;
  try {
    if (ports.isRuntimePermitted() !== true) return null;
    if (!input || !scopeFields.every(field => key(input[field])) || !isAttendanceCivilDate(input.dateJst)) return null;
    const { tenantId, organizationId, employerId, staffId, dateJst, ruleRevision } = input;
    const target = Object.freeze({ tenantId, organizationId, employerId, staffId, dateJst, ruleRevision });
    const first = await ports.readApprovedBinding(target);
    if (ports.isRuntimePermitted() !== true || !first) return null;
    const binding = structuredClone(first);
    const pins = approvalPins(binding, target);
    if (!pins) return null;
    const result = await readAttendanceSettingComparison({
      mode: 'comparison', selection: binding.setting,
      definition: { axis: binding.setting.scope.axis, allowedLayers: binding.allowedLayers, isValue: wholeRestMinutes },
    }, async selection => {
      if (ports.isRuntimePermitted() !== true) return { status: 'authorization-unavailable' };
      const read = await ports.readScopedSettings(selection);
      return ports.isRuntimePermitted() === true ? read : { status: 'authorization-unavailable' };
    });
    if (ports.isRuntimePermitted() !== true || result.status !== 'comparison-only' || result.value !== binding.approvedMinimumRestMinutes) return null;
    const found = originPins(result.origins, binding);
    const expected = originPins(binding.approvedOrigins, binding);
    if (!expected || !found || JSON.stringify(expected) !== JSON.stringify(found)) return null;

    const latest = await ports.readApprovedBinding(target);
    if (ports.isRuntimePermitted() !== true) return null;
    const fresh = latest && approvalPins(latest, target);
    if (!fresh || JSON.stringify(fresh) !== JSON.stringify(pins)) return null;
    return {
      source: 'approved', organizationId, employerId, staffId, ruleRevision,
      policyRevision: binding.approvalRevision,
      fromDateJst: binding.fromDateJst, untilDateJstExclusive: binding.untilDateJstExclusive,
      minimumRestMinutes: result.value,
    };
  } catch {
    return null;
  }
}
