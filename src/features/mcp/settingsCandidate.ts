import { z } from 'zod';
import { distinctLabel } from '@/features/attendance/settings';

const id = z.uuid().transform(value => value.toLowerCase());
const cost = z.number().int().min(0).max(100000).nullable();
const assignment = z.strictObject({ staff_id: id, default_travel_cost_yen: cost });
const assignmentEdit = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('add'), staff_id: id, default_travel_cost_yen: cost }),
  z.strictObject({ operation: z.literal('remove'), staff_id: id }),
  z.strictObject({ operation: z.literal('change_cost'), staff_id: id, default_travel_cost_yen: cost }),
]);
const assignmentCandidate = z.strictObject({
  organization_id: id, client_id: id,
  snapshot: z.strictObject({
    completeness: z.literal('complete_claimed'), assignments: z.array(assignment).max(200),
  }),
  changes: z.array(assignmentEdit).min(1).max(200),
});
const preference = z.strictObject({
  enabled: z.boolean(), frequency: z.enum(['daily','weekly']),
  pending_reports: z.boolean(), unassigned_shifts: z.boolean(),
});
const preferenceCandidate = z.strictObject({
  organization_id: id, current: preference, desired: preference,
});
export type AlertPreferences = z.output<typeof preference>;
const alertKeys = ['enabled','frequency','pending_reports','unassigned_shifts'] as const;
export function samePreferences(a: AlertPreferences, b: AlertPreferences) {
  return alertKeys.every(key=>a[key]===b[key]);
}
export function unwrapCandidate(raw: string): unknown {
  if(raw.length>250000)throw Error('候補が大きすぎます。');
  const data: unknown=JSON.parse(raw);
  return data && typeof data==='object' && 'candidate' in data ? data.candidate : data;
}
function mismatch(): never { throw Error('対象・現在の設定・候補の内容が一致しません。最新の状態を確認してください。'); }
function normalizedCost(value: string | undefined) {
  if(value===undefined||value==='') return null;
  if(!/^[0-9]+$/.test(value)||Number(value)>100000)mismatch();
  return Number(value);
}
export function inspectAssignmentCandidate(raw: string, context: {
  organizationId: string; clientId: string; staff: {id:string;name:string}[];
  ids: string[]; costs: Record<string,string>;
}) {
  const parsed=assignmentCandidate.safeParse(unwrapCandidate(raw));
  if(!parsed.success)mismatch();
  const input=parsed.data;
  if(input.organization_id!==context.organizationId.toLowerCase()||input.client_id!==context.clientId.toLowerCase())mismatch();
  const available=new Map(context.staff.map(row=>[row.id,row.name]));
  if(available.size!==context.staff.length)mismatch();
  const current=new Map(context.ids.map(staffId=>[staffId,normalizedCost(context.costs[staffId])]));
  if(current.size!==context.ids.length||input.snapshot.assignments.length!==current.size)mismatch();
  const supplied=new Map(input.snapshot.assignments.map(row=>[row.staff_id,row.default_travel_cost_yen]));
  if(supplied.size!==current.size||[...current].some(([key,value])=>!available.has(key)||!supplied.has(key)||supplied.get(key)!==value))mismatch();
  if(new Set(input.changes.map(row=>row.staff_id)).size!==input.changes.length)mismatch();
  const next=new Map(current);
  const changes=[];
  for(const edit of input.changes){
    const key=edit.staff_id;
    if(!available.has(key)||(edit.operation==='add'?current.has(key):!current.has(key)))mismatch();
    const before=current.has(key)?{cost:current.get(key)!}:null;
    const after=edit.operation==='remove'?null:{cost:edit.default_travel_cost_yen};
    if(before&&after&&before.cost===after.cost)continue;
    if(after)next.set(key,after.cost);else next.delete(key);
    changes.push({staffId:key,name:distinctLabel({id:key,name:available.get(key)!},context.staff),before,after});
  }
  if(next.size>200)mismatch();
  return { changes, ids:[...next.keys()], costs:Object.fromEntries([...next].map(([key,value])=>[key,value===null?'':String(value)])) };
}
export function inspectAlertCandidate(raw: string, organizationId: string, current: AlertPreferences) {
  const parsed=preferenceCandidate.safeParse(unwrapCandidate(raw));
  if(!parsed.success)mismatch();
  const input=parsed.data;
  if(input.organization_id!==organizationId.toLowerCase()||!samePreferences(input.current,current))mismatch();
  if(input.desired.enabled&&!input.desired.pending_reports&&!input.desired.unassigned_shifts)mismatch();
  return { desired:input.desired, changes:alertKeys.filter(key=>current[key]!==input.desired[key]).map(key=>({key,before:current[key],after:input.desired[key]})) };
}

const accountRoleCandidate=z.strictObject({
  organization_id:id,account_id:id,current_role_ids:z.array(id).max(100),
  changes:z.array(z.strictObject({operation:z.enum(['add','remove']),role_id:id})).min(1).max(100),
});
export function inspectAccountRoleCandidate(raw:string,context:{
  organizationId:string;accountId:string;currentUserId:string;isActive:boolean;isOwnerAccount:boolean;
  roleIds:string[];availableRoles:{id:string;name:string;is_dangerous:boolean}[];
}){
  const parsed=accountRoleCandidate.safeParse(unwrapCandidate(raw));
  if(!parsed.success)mismatch();
  const input=parsed.data;
  if(!context.isActive||context.isOwnerAccount||context.accountId===context.currentUserId||
    input.organization_id!==context.organizationId.toLowerCase()||input.account_id!==context.accountId.toLowerCase())mismatch();
  const available=new Map(context.availableRoles.map(role=>[role.id,role]));
  const current=new Set(context.roleIds);
  if(current.size!==context.roleIds.length||new Set(input.current_role_ids).size!==current.size||
    input.current_role_ids.length!==current.size||input.current_role_ids.some(id=>!current.has(id))||
    [...current].some(id=>!available.has(id)||available.get(id)!.is_dangerous))mismatch();
  const next=new Set(current),seen=new Set<string>(),changes=[];
  for(const change of input.changes){
    const role=available.get(change.role_id);
    if(!role||role.is_dangerous||seen.has(change.role_id)||(change.operation==='add'?current.has(role.id):!current.has(role.id)))mismatch();
    seen.add(role.id);
    if(change.operation==='add')next.add(role.id);else next.delete(role.id);
    changes.push({id:role.id,name:distinctLabel(role,context.availableRoles),operation:change.operation});
  }
  if(next.size>100)mismatch();
  return {ids:[...next],changes};
}

// Only the user-selected, already authorized Web screen supplies these values.
// No external read, storage or send. The empty change list is a comparison
// input template, not a valid save or prepared MCP candidate.
export function assignmentComparisonSource(context:Parameters<typeof inspectAssignmentCandidate>[1], selectedIds:string[]) {
  const permitted = new Set(context.staff.map(staff=>staff.id));
  const fields = [context.organizationId,context.clientId,...context.ids,...selectedIds];
  if(fields.some(value=>!id.safeParse(value).success)||permitted.size!==context.staff.length||
    new Set(context.ids).size!==context.ids.length||new Set(selectedIds).size!==selectedIds.length||
    context.ids.length>200||selectedIds.length>200||[...context.ids,...selectedIds].some(value=>!permitted.has(value)))mismatch();
  return {
    input_template:{ organization_id:context.organizationId, client_id:context.clientId,
      snapshot:{completeness:'complete_claimed' as const,assignments:context.ids.map(staff_id=>({staff_id,default_travel_cost_yen:normalizedCost(context.costs[staff_id])}))},
      changes:[] },
    selected_staff_ids:selectedIds,
  };
}
export function roleComparisonSource(context:Parameters<typeof inspectAccountRoleCandidate>[1], selectedIds:string[]) {
  const permitted=new Set(context.availableRoles.filter(role=>!role.is_dangerous).map(role=>role.id));
  if(!context.isActive||context.isOwnerAccount||context.currentUserId===context.accountId||
    [context.organizationId,context.accountId,...context.roleIds,...selectedIds].some(value=>!id.safeParse(value).success)||
    new Set(context.roleIds).size!==context.roleIds.length||new Set(selectedIds).size!==selectedIds.length||
    new Set(context.availableRoles.map(role=>role.id)).size!==context.availableRoles.length||
    context.roleIds.length>100||selectedIds.length>100||[...context.roleIds,...selectedIds].some(value=>!permitted.has(value)))mismatch();
  return {
    input_template:{ organization_id:context.organizationId,account_id:context.accountId,current_role_ids:context.roleIds,changes:[] },
    selected_role_ids:selectedIds,
  };
}
