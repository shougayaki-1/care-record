import { describe,expect,it,vi } from 'vitest';
import { readScheduleWorkbench,sendScheduleAbsenceAction,type SchedulePorts } from './scheduleWorkbench';
import { schedulePlan } from '@/features/attendance-v2/schedule/versionedScheduleContract';
const organizationId='38100000-0000-4000-8000-000000000001',actorId='38100000-0000-4000-8000-000000000002',
 sessionId='38100000-0000-4000-8000-000000000003',proposalId='38100000-0000-4000-8000-000000000004',
 reviewId='38100000-0000-4000-8000-000000000005';
const scope={organizationId,actorId,sessionId},day='2027-01-31';
const common={grantVersion:4,workerLabel:'合成職員',officeLabel:'合成事業所',day,previous:null};
const propose={...common,action:'propose-absence',absencePin:'a'.repeat(64),expectedPrevious:null};
const confirmation={...common,action:'confirm-absence',proposalId,reviewId,reason:'担当予定がないことを合成確認',
 proposedAt:'2099-01-01T00:00:00Z',expiresAt:'2099-01-01T00:30:00Z',canReauthenticateWithPassword:true};
function ports(card:unknown=propose) {return {
 permitted:vi.fn(()=>true),workspace:vi.fn(async():Promise<unknown>=>scope),admission:vi.fn(async():Promise<unknown>=>({day})),
 read:vi.fn(async():Promise<unknown>=>({day,cards:[]})),readAbsences:vi.fn(async():Promise<unknown>=>({day,cards:[card]})),
 propose:vi.fn(async():Promise<unknown>=>'proposed'),confirm:vi.fn(async():Promise<unknown>=>'confirmed'),
 proof:vi.fn(async():Promise<unknown>=>'b'.repeat(43)),proposeAbsence:vi.fn(async():Promise<unknown>=>'proposed'),
 confirmAbsence:vi.fn(async():Promise<unknown>=>'confirmed'),
 } satisfies SchedulePorts;}
function form(action:'propose-absence'|'confirm-absence',value='合成確認') {
 const f=new FormData();f.set('intent',action);f.set(action==='propose-absence'?'reason':'password',value);return f;
}
describe('explicit no-assignment distinct from missing or cancelled',()=>{
 it('accepts only the confirmed empty plan shape without normalizing missing rows',()=>{
  expect(schedulePlan.safeParse({kind:'no-schedule',intervals:[]}).success).toBe(true);
  expect(schedulePlan.safeParse({kind:'cancelled',intervals:[]}).success).toBe(true);
  expect(schedulePlan.safeParse({kind:'no-schedule',intervals:[{startSecond:1,endSecond:2}]}).success).toBe(false);
  expect(schedulePlan.safeParse({kind:'scheduled',intervals:[]}).success).toBe(false);
 });
 it('holds feature-off, unavailable absence source and stale workspace, leaves existing plan reader intact',async()=>{
  const p=ports();p.permitted.mockReturnValue(false);
  expect(await readScheduleWorkbench(p,day)).toBeNull();expect(p.readAbsences).not.toHaveBeenCalled();
  p.permitted.mockReturnValue(true);p.readAbsences.mockResolvedValue(null);
  expect((await readScheduleWorkbench(p,day))?.absenceEntries).toEqual([]);
  p.readAbsences.mockResolvedValue({day,cards:[propose]});
  p.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({...scope,sessionId:actorId});
  expect(await readScheduleWorkbench(p,day)).toBeNull();
 });
 it('only submits explicit human reason with exact native absence pin, no ordinary proposal',async()=>{
  const p=ports();const pin=(await readScheduleWorkbench(p,day))!.absenceEntries[0].pin!;
  expect(await sendScheduleAbsenceAction(p,pin,'idle',form('propose-absence',''))).toBe('unavailable');
  expect(p.proposeAbsence).not.toHaveBeenCalled();
  expect(await sendScheduleAbsenceAction(p,pin,'idle',form('propose-absence'))).toBe('proposed');
  expect(p.proposeAbsence).toHaveBeenCalledWith({organizationId,day,grantVersion:4,absencePin:propose.absencePin,expectedPrevious:null,reason:'合成確認'});
  expect(p.propose).not.toHaveBeenCalled();expect(p.confirmAbsence).not.toHaveBeenCalled();
 });
 it('separately reauthenticates confirmation then rechecks native absence and exact scope',async()=>{
  const p=ports(confirmation);const pin=(await readScheduleWorkbench(p,day))!.absenceEntries[0].pin!;
  p.proof.mockImplementationOnce(async()=>{p.readAbsences.mockResolvedValue(null);return 'b'.repeat(43);});
  expect(await sendScheduleAbsenceAction(p,pin,'idle',form('confirm-absence'))).toBe('unavailable');
  expect(p.confirmAbsence).not.toHaveBeenCalled();
  p.readAbsences.mockResolvedValue({day,cards:[confirmation]});
  expect(await sendScheduleAbsenceAction(p,pin,'idle',form('confirm-absence'))).toBe('confirmed');
  expect(p.confirmAbsence).toHaveBeenCalledWith({organizationId,day,grantVersion:4,proposalId,reviewId,proof:'b'.repeat(43)});
 });
 it('no automatic resend after unknown dispatch, expired candidate cannot confirm',async()=>{
  const p=ports();const pin=(await readScheduleWorkbench(p,day))!.absenceEntries[0].pin!;
  p.proposeAbsence.mockRejectedValue(new Error('unknown'));
  expect(await sendScheduleAbsenceAction(p,pin,'idle',form('propose-absence'))).toBe('unknown');
  expect(await sendScheduleAbsenceAction(p,pin,'unknown',form('propose-absence'))).toBe('unknown');
  expect(p.proposeAbsence).toHaveBeenCalledTimes(1);
  const q=ports({...confirmation,proposedAt:'2000-01-01T00:00:00Z',expiresAt:'2000-01-01T00:30:00Z'});
  const card=(await readScheduleWorkbench(q,day))?.absenceEntries[0];
  expect(card?.pin).toBeNull();expect(card?.view).not.toHaveProperty('reason');
 });
});
