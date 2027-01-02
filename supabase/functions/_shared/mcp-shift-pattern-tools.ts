import { z } from 'npm:zod@^4.3.6';
import { draftShiftPatterns } from './mcp-shift-pattern-candidates.ts';
const guid = z.guid();
const time = z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/);
const segment = z.strictObject({
  start_time:time,end_time:time,service_type_id:guid.nullable(),
  staffs:z.array(z.strictObject({staff_id:guid,staff_role_id:guid.nullable()})).min(1).max(20),
});
export const shiftPatternDraftInput = z.strictObject({
  organization_id:guid,
  month:z.string().regex(/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/),
  rows:z.array(z.strictObject({
    line:z.number().int().min(1).max(10000),date:z.iso.date(),
    schedule:z.strictObject({client_id:guid,start_time:time,end_time:time,segments:z.array(segment).min(1).max(32)}).nullable(),
  })).min(1).max(100),
  explicit_patterns:z.array(z.strictObject({
    baseline_line:z.number().int().min(1).max(10000),member_lines:z.array(z.number().int().min(1).max(10000)).min(1).max(100),
    weekdays:z.array(z.enum(['SU','MO','TU','WE','TH','FR','SA'])).min(1).max(7),
    recurrence:z.discriminatedUnion('frequency',[
      z.strictObject({frequency:z.literal('WEEKLY'),interval:z.union([z.literal(1),z.literal(2),z.literal(3),z.literal(4)]),anchor:z.literal('month_start')}),
      z.strictObject({frequency:z.literal('MONTHLY'),weeks:z.array(z.number().int().min(1).max(5)).min(1).max(5)}),
    ]),
  })).max(20).optional(),
});
export function planShiftPatternDrafts(args: z.infer<typeof shiftPatternDraftInput>, appOrigin?:string) {
  const output=draftShiftPatterns(args);
  let url:string|null=null;
  try {
    const u=new URL(appOrigin??'');
    if(u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash){
      u.pathname='/app/shifts/manage';u.searchParams.set('mcpOrg',args.organization_id);u.searchParams.set('shiftTab','patterns');u.searchParams.set('month',args.month);url=u.href;
    }
  }catch{/* No navigation for invalid origin. */}
  return {...output, candidates:output.candidates.map(c=>({...c,review_payload:{draft:c.draft,month:args.month,exceptions:c.exceptions.map(e=>({line:e.line,date:e.date,reason:e.reason,observed_schedule:e.observed_schedule})),unverified_days:c.unverified_days}})), pattern_review_url:url};
}
