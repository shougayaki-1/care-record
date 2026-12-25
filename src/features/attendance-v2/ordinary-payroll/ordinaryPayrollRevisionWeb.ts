import 'server-only';
import { z } from 'zod';
import { isPrivilegeJstDate } from '../privileged-delegation/privilegeScope';
import { computeOrdinaryHourlyLine } from './ordinaryPayroll';

const id = z.uuid();
const positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const boundedSeconds = positive.max(31 * 86400);
const wholeYen = positive.max(744_000_000);
const date = z.string().refine(isPrivilegeJstDate);
const workspace = z.strictObject({ organizationId:id, actorId:id, sessionId:z.string().min(1).max(512) });
const reply = z.discriminatedUnion('status', [
  z.strictObject({status:z.literal('denied')}),
  z.strictObject({status:z.literal('held')}),
  z.strictObject({
    status:z.enum(['unfinalized','finalized']), caseId:id, periodStart:date, correctedWorkDate:date,
    priorCloseVersion:positive, attendanceCloseVersion:positive, rateRevision:positive, hourlyYen:positive.max(1_000_000),
    priorWorkedSeconds:boundedSeconds, priorGrossYen:wholeYen,
    confirmedWorkedSeconds:boundedSeconds, grossYen:wholeYen,
    workedSecondsDifference:z.number().int().min(-(31 * 86400)).max(31 * 86400),
    grossYenDifference:z.number().int().min(-744_000_000).max(744_000_000),
  }),
]);
type Workspace = z.infer<typeof workspace>;
type Revision = Extract<z.infer<typeof reply>,{caseId:string}>;
export type OrdinaryPayrollRevisionView = Readonly<Omit<Revision,'caseId'>>;
type Ports = Readonly<{
  permitted:()=>boolean;
  workspace:()=>Promise<unknown>;
  read:(scope:Readonly<{organizationId:string;caseId:string}>)=>Promise<unknown>;
}>;
function same(a:Workspace,b:Workspace) {
  return a.organizationId===b.organizationId && a.actorId===b.actorId && a.sessionId===b.sessionId;
}
function valid(row:Revision) {
  const prior=computeOrdinaryHourlyLine(row.priorWorkedSeconds,row.hourlyYen);
  const current=computeOrdinaryHourlyLine(row.confirmedWorkedSeconds,row.hourlyYen);
  return row.periodStart.endsWith('-01') && row.correctedWorkDate.slice(0,7)===row.periodStart.slice(0,7)
    && row.priorCloseVersion<row.attendanceCloseVersion
    && prior.state==='calculated' && prior.grossYen===row.priorGrossYen
    && current.state==='calculated' && current.grossYen===row.grossYen
    && current.confirmedWorkedSeconds-prior.confirmedWorkedSeconds===row.workedSecondsDifference
    && current.grossYen-prior.grossYen===row.grossYenDifference;
}
export function ordinaryPayrollRevisionWeb(ports:Ports) {
  return async function read(caseId:unknown):Promise<OrdinaryPayrollRevisionView|null> {
    try {
      const parsed=id.safeParse(caseId);
      if (!parsed.success || !ports.permitted()) return null;
      const before=workspace.safeParse(await ports.workspace());
      if (!before.success || !ports.permitted()) return null;
      const scope={organizationId:before.data.organizationId,caseId:parsed.data};
      const received=reply.safeParse(await ports.read(scope));
      if (!received.success || !ports.permitted() || !('caseId' in received.data)
        || received.data.caseId!==parsed.data || !valid(received.data)) return null;
      const now=workspace.safeParse(await ports.workspace());
      if (!now.success || !same(before.data,now.data) || !ports.permitted()) return null;
      const fresh=reply.safeParse(await ports.read(scope));
      if (!fresh.success || !ports.permitted() || !('caseId' in fresh.data)
        || JSON.stringify(fresh.data)!==JSON.stringify(received.data)) return null;
      const row=fresh.data;
      return {
        status:row.status,periodStart:row.periodStart,correctedWorkDate:row.correctedWorkDate,
        priorCloseVersion:row.priorCloseVersion,attendanceCloseVersion:row.attendanceCloseVersion,rateRevision:row.rateRevision,
        hourlyYen:row.hourlyYen,priorWorkedSeconds:row.priorWorkedSeconds,priorGrossYen:row.priorGrossYen,
        confirmedWorkedSeconds:row.confirmedWorkedSeconds,grossYen:row.grossYen,
        workedSecondsDifference:row.workedSecondsDifference,grossYenDifference:row.grossYenDifference,
      };
    } catch { return null; }
  };
}
