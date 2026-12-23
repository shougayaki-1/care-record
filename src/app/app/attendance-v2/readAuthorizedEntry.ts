import 'server-only';

import { z } from 'zod';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { AttendanceV2SettingDisplayLabel } from '@/features/attendance-v2/settings-resolution/readPersistedSettingComparison';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceWorkspace } from './me/readSelfAttendanceWorkspace';

const positiveVersion = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const admissionScope = z.strictObject({ actorId:z.uuid(),organizationId:z.uuid() });
// The SQL listing is already filtered to exact scope/operation grants. The
// entrance only needs the grants' mode/scope and version stamps, not values.
// Never return even a partial listing, a target UUID or an authorization proof.
const settingSelection = z.strictObject({
  actorId:z.uuid(),organizationId:z.uuid(), modeVersion:positiveVersion,grantVersion:positiveVersion,
  headVersion:positiveVersion.nullable(),
  axis:z.enum(['employer-staff','employment-contract','payroll-contract','contract-and-work-condition',
    'workplace','permission-scope']),
  label:AttendanceV2SettingDisplayLabel.nullable(),
});
const settingGrants = z.array(settingSelection).min(1).max(13);
type Scope = z.infer<typeof admissionScope>;
type OwnRead = Awaited<ReturnType<typeof readAttendanceV2SelfContext>>;
type Entry = Readonly<{ kind:'hidden' }> | Readonly<{
  kind:'available';
  selfCurrent: boolean;
  selfComparison: boolean;
  settings: 'available' | 'held' | 'unavailable';
}>;
const hidden = { kind:'hidden' } as const;

function bound(read: OwnRead, scope: Scope, projection: 'current' | 'comparison') {
  if (read.status !== 'available-context' || read.actorId !== scope.actorId
    || read.organizationId !== scope.organizationId || read.projection !== projection
    || (projection === 'current' ? read.mode !== 'formal' : read.mode !== 'comparison' && read.mode !== 'formal'))
    return null;
  return {
    mode:read.mode, modeVersion:read.modeVersion, grantVersion:read.grantVersion, staffId:read.staffId,
  };
}

async function settingGrantProof(scope: Scope) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  try {
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data,error } = await client.rpc('list_attendance_v2_setting_comparison_selections',{
      p_organization_id:scope.organizationId,
    });
    if (!isAttendanceV2RuntimePermitted()) return null;
    const result = settingGrants.safeParse(data);
    if (error || !result.success || result.data.some(grant => grant.actorId !== scope.actorId ||
      grant.organizationId !== scope.organizationId)) return null;
    const unique = new Set(result.data.map(grant=>grant.grantVersion));
    if (unique.size !== result.data.length) return null;
    const modeVersion = result.data[0].modeVersion;
    if (result.data.some(row=>row.modeVersion!==modeVersion)) return null;
    return {
      modeVersion, count:result.data.length,
      grants:result.data.sort((a,b) => a.grantVersion < b.grantVersion ? -1 : a.grantVersion > b.grantVersion ? 1 : 0),
    };
  } catch { return null; }
}

async function capture(scope: Scope) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const [selfCurrent,selfComparison,settings] = await Promise.all([
    readAttendanceV2SelfContext({ organizationId:scope.organizationId,projection:'current' }),
    readAttendanceV2SelfContext({ organizationId:scope.organizationId,projection:'comparison' }),
    settingGrantProof(scope),
  ]);
  if (!isAttendanceV2RuntimePermitted()) return null;
  const current = bound(selfCurrent,scope,'current');
  const comparison = bound(selfComparison,scope,'comparison');
  const generations = [current?.modeVersion,comparison?.modeVersion,settings?.modeVersion]
    .filter(v => v !== undefined);
  // The setting screen is a comparison-mode operation, not a V2 owner menu.
  if (new Set(generations).size > 1 || (current && settings)
    || (comparison?.mode==='formal' && settings)
    || (current && comparison && (current.staffId!==comparison.staffId || current.grantVersion!==comparison.grantVersion)))
    return null;
  return { current,comparison,settings };
}

function sameScope(a: Scope,b: Scope) {
  return a.actorId===b.actorId && a.organizationId===b.organizationId;
}

/** Only reports navigation capabilities, not permission to read data. */
export async function readAuthorizedAttendanceV2Entry(): Promise<Entry> {
  if (!isAttendanceV2RuntimePermitted()) return hidden;
  try {
    const selected = admissionScope.safeParse(await readSelfAttendanceWorkspace());
    if (!isAttendanceV2RuntimePermitted() || !selected.success) return hidden;
    const before = await capture(selected.data);
    if (!before || (!before.current && !before.comparison && !before.settings)) return hidden;

    if (!isAttendanceV2RuntimePermitted()) return hidden;
    const latest = admissionScope.safeParse(await readSelfAttendanceWorkspace());
    if (!isAttendanceV2RuntimePermitted() || !latest.success || !sameScope(selected.data,latest.data)) return hidden;
    const after = await capture(latest.data);
    if (!after || !isAttendanceV2RuntimePermitted() || JSON.stringify(before)!==JSON.stringify(after)) return hidden;

    // The settings and self RPCs are separate operation-bound reads. Hide this
    // receipt if the authenticated workspace changes during the final read.
    const final = admissionScope.safeParse(await readSelfAttendanceWorkspace());
    if (!isAttendanceV2RuntimePermitted() || !final.success || !sameScope(selected.data,final.data)) return hidden;
    return {
      kind:'available', selfCurrent:after.current !== null,selfComparison:after.comparison !== null,
      settings: !after.settings ? 'unavailable' : after.settings.count > 12 ? 'held' : 'available',
    };
  } catch { return hidden; }
}
