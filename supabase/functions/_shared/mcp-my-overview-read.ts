import { z } from 'npm:zod@^4.3.6';

const section = z.enum(['schedule', 'records', 'attendance', 'statements']);
export const myOverviewReadSelector = z.strictObject({
  organization_id: z.uuid(),
  start: z.iso.date(),
  end: z.iso.date(),
  section,
});
const isoTime = z.iso.datetime({ offset: true });
const count = z.int().nonnegative();
const eventState = z.enum(['pending','confirmed','remanded','cancelled']);
const stateRow = z.strictObject({
  day: z.iso.date(), status: z.enum(['ready','held','excluded']),
  workedSeconds: count.nullable(), plannedSeconds: count.nullable(), paidLeaveSeconds: count.nullable(),
  pendingCount: count.nullable(), leaveStatuses: z.array(eventState).max(1000).nullable(),
  revisedEventStatuses: z.array(eventState).max(1000).nullable(),
});
const rowSchemas = {
  schedule: z.strictObject({ id: z.guid(), start_at: isoTime, end_at: isoTime, status: z.enum(['draft','published','cancelled']).nullable() }),
  records: z.strictObject({ id: z.guid(), start_at: isoTime, status: z.enum(['pending','approved','remanded']) }),
  attendance: stateRow,
  statements: z.strictObject({ id: z.guid(), period_start: z.iso.date(), period_end: z.iso.date(), revision: count.positive(), released_at: isoTime }),
};
type Input = z.output<typeof myOverviewReadSelector>;

export async function readMyOverviewSection(input: Input, rpc: (args: {p_org:string;p_start:string;p_end:string;p_section:string}) => PromiseLike<{data:unknown;error:unknown}>) {
  const unavailable = { state: 'unavailable', section: input.section } as const;
  try {
    const { organization_id, start, end, section } = myOverviewReadSelector.parse(input);
    const days = (Date.parse(end)-Date.parse(start))/86_400_000;
    if (!Number.isInteger(days) || days<1 || days>31) return unavailable;
    const {data,error}=await rpc({p_org:organization_id,p_start:start,p_end:end,p_section:section});
    if (error) return unavailable;
    const parsed=z.strictObject({section:z.literal(section),start:z.literal(start),end:z.literal(end),
      hasMore:z.boolean(), rows:z.array(rowSchemas[section]).max(100)}).safeParse(data);
    if (!parsed.success) return unavailable;
    const rows=parsed.data.rows;
    // No missing day is interpreted as a normal zero. The DB returns each
    // day once, including not-applicable days. Never synthesize a total.
    if(section==='attendance'){
      if(parsed.data.hasMore||rows.length!==days||!rows.every((r,i)=>
        'day' in r && Date.parse(r.day)===Date.parse(start)+i*86_400_000 &&
        (r.status==='ready'||r.workedSeconds===null&&r.paidLeaveSeconds===null)&&
        (r.status!=='excluded'||r.plannedSeconds===null&&r.pendingCount===null&&r.leaveStatuses===null&&r.revisedEventStatuses===null))) return unavailable;
    }else if(new Set(rows.map(r=>'id' in r?r.id:null)).size!==rows.length)return unavailable;
    return {state:'available',...parsed.data} as const;
  }catch{return unavailable;}
}
