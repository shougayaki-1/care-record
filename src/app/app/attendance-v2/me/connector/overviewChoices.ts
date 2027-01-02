import 'server-only';

import { z } from 'zod';
import { asNullableRpcArg } from '@/types/json';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';

const row = z.strictObject({
  session: z.uuid(), client: z.uuid(), name: z.string(), created: z.iso.datetime({ offset: true }),
  attendance: z.boolean(), statements: z.boolean(),
});
const change = z.strictObject({
  session: z.uuid(), purpose: z.enum(['attendance', 'statements']), choice: z.enum(['allow', 'stop']),
});
export async function readMyOverviewChoices() {
  const workspace = await readSelfAttendanceActiveWorkspace();
  if (!workspace) return null;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('mcp_personal_overview_choices', {
    p_org: workspace.organizationId, p_session: asNullableRpcArg<string>(null),
    p_purpose: asNullableRpcArg<string>(null), p_choice: 'list',
  });
  const result = z.array(row).safeParse(data);
  return !error && result.success ? result.data : null;
}

export async function recordMyOverviewChoice(input: unknown) {
  const workspace = await readSelfAttendanceActiveWorkspace();
  const parsed = change.safeParse(input);
  if (!workspace || !parsed.success) return false;
  const { session, purpose, choice } = parsed.data;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('mcp_personal_overview_choices', {
    p_org: workspace.organizationId, p_session: session, p_purpose: purpose, p_choice: choice,
  });
  return !error && z.strictObject({ state: z.literal(choice === 'allow' ? 'allowed' : 'stopped') }).safeParse(data).success;
}

const adminRow = z.strictObject({
  session: z.uuid(), client: z.uuid(), name: z.string(), created: z.iso.datetime({ offset: true }),
  allowed: z.boolean(),
});
const adminChange = z.strictObject({ session: z.uuid(), choice: z.enum(['allow', 'stop']) });

/** The owner-only projection is a distinct, explicit choice, not implied by
 * the personal consent. The DB also enforces current owner and session. */
export async function readAdminOverviewChoices() {
  const workspace = await readSelfAttendanceActiveWorkspace();
  if (!workspace) return null;
  const db = await createSessionClient();
  const {data,error}=await db.rpc('mcp_personal_overview_choices',{
    p_org:workspace.organizationId,p_session:asNullableRpcArg<string>(null),
    p_purpose:'admin_attendance',p_choice:'list',
  });
  const result=z.array(adminRow).safeParse(data);
  return !error&&result.success?result.data:null;
}
export async function recordAdminOverviewChoice(input:unknown) {
  const workspace=await readSelfAttendanceActiveWorkspace();
  const parsed=adminChange.safeParse(input);
  if(!workspace||!parsed.success)return false;
  const db=await createSessionClient();
  const {data,error}=await db.rpc('mcp_personal_overview_choices',{
    p_org:workspace.organizationId,p_session:parsed.data.session,p_purpose:'admin_attendance',p_choice:parsed.data.choice,
  });
  return !error&&z.strictObject({state:z.literal(parsed.data.choice==='allow'?'allowed':'stopped')}).safeParse(data).success;
}

const payrollTarget = z.strictObject({staff:z.uuid(),contract:z.uuid(),start:z.iso.date(),end:z.iso.date()})
  .refine(v=>v.start<v.end&&(Date.parse(v.end)-Date.parse(v.start))/86_400_000<=62);
const payrollList=z.strictObject({targetName:z.string(),sessions:z.array(adminRow)});
const payrollCurrent=z.strictObject({session:z.uuid(),client:z.uuid(),staff:z.uuid(),contract:z.uuid(),
  start:z.iso.date(),end:z.iso.date(),expires:z.iso.datetime({offset:true})});
const payrollChange=z.strictObject({session:z.uuid(),staff:z.uuid(),contract:z.uuid(),start:z.iso.date(),end:z.iso.date(),choice:z.enum(['allow','stop'])})
  .refine(v=>v.start<v.end&&(Date.parse(v.end)-Date.parse(v.start))/86_400_000<=62);
export type PayrollStatusConsentTarget=z.output<typeof payrollTarget>;

export async function readPayrollStatusChoices(target:unknown) {
  const workspace=await readSelfAttendanceActiveWorkspace(), parsed=payrollTarget.safeParse(target);
  if(!workspace||!parsed.success)return null;
  const t=parsed.data,db=await createSessionClient();
  const {data,error}=await db.rpc('mcp_admin_payroll_status_choice',{
    p_org:workspace.organizationId,p_session:asNullableRpcArg<string>(null),p_staff:t.staff,p_contract:t.contract,
    p_start:t.start,p_end:t.end,p_choice:'list',
  });
  const result=payrollList.safeParse(data);
  return !error&&result.success?{target:t,...result.data}:null;
}
export async function readCurrentPayrollStatusChoices(){
  const workspace=await readSelfAttendanceActiveWorkspace();
  if(!workspace)return null;
  const db=await createSessionClient(), nil=asNullableRpcArg<string>(null);
  const {data,error}=await db.rpc('mcp_admin_payroll_status_choice',{
    p_org:workspace.organizationId,p_session:nil,p_staff:nil,p_contract:nil,p_start:nil,p_end:nil,p_choice:'current',
  });
  const result=z.array(payrollCurrent).safeParse(data);
  return !error&&result.success?result.data:null;
}
export async function recordPayrollStatusChoice(input:unknown){
  const workspace=await readSelfAttendanceActiveWorkspace(),parsed=payrollChange.safeParse(input);
  if(!workspace||!parsed.success)return false;
  const t=parsed.data,db=await createSessionClient();
  const {data,error}=await db.rpc('mcp_admin_payroll_status_choice',{
    p_org:workspace.organizationId,p_session:t.session,p_staff:t.staff,p_contract:t.contract,
    p_start:t.start,p_end:t.end,p_choice:t.choice,
  });
  return !error&&z.strictObject({state:z.literal(t.choice==='allow'?'allowed':'stopped')}).safeParse(data).success;
}
