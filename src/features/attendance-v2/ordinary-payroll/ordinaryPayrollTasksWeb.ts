import 'server-only';
import { z } from 'zod';
import { isPrivilegeJstDate } from '../privileged-delegation/privilegeScope';

const id = z.uuid();
const month = z.string().refine(s => s.endsWith('-01') && isPrivilegeJstDate(s));
const workspace = z.strictObject({ organizationId: id, actorId: id, sessionId: z.string().min(1).max(512) });
const stage = z.enum(['review', 'finalize', 'release', 'issue', 'retrieve', 'adjustment', 'view']);
const label = z.string().min(1).max(120).refine(s => !/[\u0000-\u001f\u007f]/u.test(s));
const card = z.strictObject({ caseId: id, workerLabel: label, periodStart: month, stage,
  expiresAt: z.iso.datetime({offset:true}).nullable() });
const result = z.discriminatedUnion('status', [
  z.strictObject({status:z.literal('denied')}),
  z.strictObject({status:z.literal('ready'),tasks:z.array(card).min(1).max(40)}),
]);
type Workspace = z.infer<typeof workspace>;
export type OrdinaryPayrollTask = z.infer<typeof card>;
export const ORDINARY_PAYROLL_TASK_PATH = '/app/attendance-v2/payroll/ordinary';
const decisionStages = new Set(['review','finalize','release']);
function same(a:Workspace,b:Workspace) {
  return a.organizationId===b.organizationId && a.actorId===b.actorId && a.sessionId===b.sessionId;
}
export function ordinaryPayrollTaskWeb(ports:Readonly<{
  enabled:()=>boolean;
  workspace:()=>Promise<unknown>;
  list:(organizationId:string,periodStart:string)=>Promise<unknown>;
}>) {
  async function read(period:unknown) {
    const parsed = month.safeParse(period);
    if (!parsed.success || !ports.enabled()) return null;
    try {
      const w=workspace.safeParse(await ports.workspace());
      if(!w.success || !ports.enabled()) return null;
      const raw=result.safeParse(await ports.list(w.data.organizationId,parsed.data));
      if(!raw.success || raw.data.status!=='ready' || !ports.enabled()) return null;
      const after=workspace.safeParse(await ports.workspace());
      if(!after.success || !same(w.data,after.data) || !ports.enabled()) return null;
      // Only native authorized cards, on the exact month and same live session.
      const reread=result.safeParse(await ports.list(after.data.organizationId,parsed.data));
      if(!reread.success || reread.data.status!=='ready' || !ports.enabled()
        || JSON.stringify(reread.data)!==JSON.stringify(raw.data)) return null;
      const finalWorkspace=workspace.safeParse(await ports.workspace());
      if(!finalWorkspace.success||!same(finalWorkspace.data,after.data)||!ports.enabled())return null;
      const tasks=reread.data.tasks;
      if(new Set(tasks.map(t=>t.caseId)).size!==tasks.length
        || tasks.some(t=>t.periodStart!==parsed.data || decisionStages.has(t.stage)!==(t.expiresAt!==null)
          || (t.expiresAt!==null && Date.parse(t.expiresAt)<=Date.now()))) return null;
      return {periodStart:parsed.data,tasks,workspace:finalWorkspace.data};
    } catch { return null; }
  }
  return {read};
}
