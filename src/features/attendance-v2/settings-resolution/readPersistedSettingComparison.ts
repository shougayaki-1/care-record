import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { isAttendanceCivilDate } from './resolveAttendanceSetting';

const uuid = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const civilDate = z.string().refine(isAttendanceCivilDate);
const axis = z.enum(['employer-staff','employment-contract','payroll-contract','contract-and-work-condition',
  'workplace','permission-scope']);
export const AttendanceV2SettingDisplayLabel = z.enum([
  'source-selection','schedule-rules','display-rules','effective-conditions',
]);
const selector = z.strictObject({ organizationId:uuid, grantVersion:version, onDate:civilDate });
const headSchema = z.strictObject({
  ...selector.shape, actorId:uuid, axis, label:AttendanceV2SettingDisplayLabel.nullable(), mode:z.literal('comparison'),
  modeVersion:version, headVersion:version, version,
});
const listedHeadSchema = headSchema.pick({
  actorId:true,axis:true,label:true,modeVersion:true,headVersion:true,
});
const origin = z.strictObject({
  layer:z.enum(['organization','workplace','group','staff']), from:civilDate, until:civilDate.nullable(),
}).refine(o=>o.until===null||o.from<o.until);
const holdState = z.enum(['projection-held','configuration-held','priority-held','unset']);
const comparison = z.union([
  z.strictObject({ head:headSchema,state:z.literal('comparison-only'),
    value:z.union([z.boolean(),z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)]),
    origins:z.array(origin).min(1).max(500),
  }),
  z.strictObject({ head:headSchema,state:holdState }),
]);
type Head = z.infer<typeof headSchema>;
type Hold = z.infer<typeof holdState>;
export type AttendanceV2SettingComparisonSelection = Readonly<z.infer<typeof selector>>;
type ListedHead = Readonly<z.infer<typeof listedHeadSchema>>;
export type PersistedAttendanceSettingComparison =
  | Readonly<{ status:'off' }>
  | Readonly<{ status:'unresolved';reason:Hold | 'invalid-input' | 'read-failed' | 'authorization' | 'snapshot-mismatch' }>
  | Readonly<{ status:'comparison-only';value:number|boolean;origins:readonly z.infer<typeof origin>[] }>;

const off = { status:'off' } as const;
const unreadable = { status:'unresolved',reason:'read-failed' } as const;
const unauthorized = { status:'unresolved',reason:'authorization' } as const;
const stale = { status:'unresolved',reason:'snapshot-mismatch' } as const;

function exactHead(head: Head,selection: AttendanceV2SettingComparisonSelection,actorId:string) {
  return head.actorId===actorId&&head.organizationId===selection.organizationId
    &&head.grantVersion===selection.grantVersion&&head.onDate===selection.onDate;
}
function sameHead(a:Head,b:Head) {
  return a.actorId===b.actorId&&a.organizationId===b.organizationId&&a.axis===b.axis&&a.label===b.label&&a.onDate===b.onDate
    &&a.mode===b.mode&&a.modeVersion===b.modeVersion&&a.grantVersion===b.grantVersion
    &&a.headVersion===b.headVersion&&a.version===b.version;
}

/** Browser-session facade for explicitly approved, non-sensitive comparison
 * values. The DB only returns the sanitized selected value and effective
 * layer/date. Neither exact assignment/source IDs nor inactive row data cross
 * the direct Data API. Nothing returned constitutes a formal rule or salary.
 */
export async function readPersistedAttendanceSettingComparison(
  input: AttendanceV2SettingComparisonSelection,
  listedHead?: ListedHead,
): Promise<PersistedAttendanceSettingComparison> {
  if (!isAttendanceV2RuntimePermitted()) return off;
  try {
    const parsed=selector.safeParse(input);
    const expected = listedHead === undefined ? null : listedHeadSchema.safeParse(listedHead);
    if(!parsed.success || (expected && !expected.success)) return { status:'unresolved',reason:'invalid-input' };
    const selected=parsed.data;
    const args={ p_organization_id:selected.organizationId,p_selection:selected.grantVersion,p_on_date:selected.onDate };
    const actor=await getAuthedUser();
    if(!isAttendanceV2RuntimePermitted()) return off;
    const db=await createSessionClient();
    if(!isAttendanceV2RuntimePermitted()) return off;
    const initial=await db.rpc('read_attendance_v2_setting_comparison_value',args);
    if(!isAttendanceV2RuntimePermitted()) return off;
    if(initial.error) return initial.error.code==='42501' ? unauthorized : unreadable;
    if(initial.data===null) return unauthorized;
    const decoded=comparison.safeParse(initial.data);
    if(!decoded.success) return unreadable;
    const value=decoded.data;
    if(!exactHead(value.head,selected,actor.id)) return stale;
    if(expected?.success && (
      value.head.actorId!==expected.data.actorId || value.head.axis!==expected.data.axis || value.head.label!==expected.data.label
      || value.head.modeVersion!==expected.data.modeVersion || value.head.headVersion!==expected.data.headVersion
    )) return stale;
    if(value.state==='comparison-only' && (value.head.axis!=='workplace' || value.head.label===null
      || value.origins.some(o=>o.from>selected.onDate || (o.until!==null && selected.onDate>=o.until)))) return stale;

    if(!isAttendanceV2RuntimePermitted()) return off;
    if((await getAuthedUser()).id!==actor.id) return unauthorized;
    if(!isAttendanceV2RuntimePermitted()) return off;
    const freshDb=await createSessionClient();
    if(!isAttendanceV2RuntimePermitted()) return off;
    const fresh=await freshDb.rpc('read_attendance_v2_setting_comparison_head',args);
    if(!isAttendanceV2RuntimePermitted()) return off;
    if(fresh.error) return fresh.error.code==='42501' ? unauthorized : unreadable;
    if(fresh.data===null) return unauthorized;
    const reread=headSchema.safeParse(fresh.data);
    if(!reread.success||!sameHead(value.head,reread.data)) return stale;
    return value.state==='comparison-only' ? { status:'comparison-only',value:value.value,origins:value.origins }
      : { status:'unresolved',reason:value.state };
  } catch { return unreadable; }
}
