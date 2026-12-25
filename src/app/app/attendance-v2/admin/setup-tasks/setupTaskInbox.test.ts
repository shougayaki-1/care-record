import { describe,expect,it,vi } from 'vitest';
import { parseSetupTaskCursor,readSetupTaskInbox,setupTaskUrl } from './setupTaskInbox';
vi.mock('server-only',()=>({}));
const org='51000000-0000-4000-8000-000000000001',actor='51000000-0000-4000-8000-000000000002',id='51000000-0000-4000-8000-000000000003';
const ws={organizationId:org,actorId:actor,sessionId:'59000000-0000-4000-8000-000000000091'};
const manual={kind:'manual-issue' as const,stage:'review' as const,decisionId:id,label:'合成職員',
 expiresAt:'2999-07-01T12:00:00Z',effectiveFrom:'2026-07-01',effectiveUntil:'2026-08-01'};
const payroll={...manual,kind:'payroll-setup' as const,stage:'apply' as const};
const ok={status:'ready',tasks:[manual],next:null};
function ports(){return {permitted:vi.fn(()=>true),payrollPermitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>ws),
 readPage:vi.fn(async():Promise<unknown>=>ok)};}
describe('ordinary setup authorized task discovery',()=>{
 it('rejects a malformed session before reading any task',async()=>{
  const p=ports();p.readWorkspace.mockResolvedValue({...ws,sessionId:'session'});
  expect(await readSetupTaskInbox(p)).toBeNull();expect(p.readPage).not.toHaveBeenCalled();
 });
 it('does not fetch while disabled; uses current role only and exact target routes',async()=>{
  const p=ports();p.permitted.mockReturnValue(false);
  expect(await readSetupTaskInbox(p)).toBeNull();expect(p.readPage).not.toHaveBeenCalled();
  p.permitted.mockReturnValue(true);expect((await readSetupTaskInbox(p))?.tasks).toEqual([manual]);
  expect(p.readPage).toHaveBeenLastCalledWith(org,true,null);
  expect(setupTaskUrl(manual)).toBe('/app/attendance-v2/admin/permissions/self-submission/'+id);
  expect(setupTaskUrl({...payroll,stage:'review'})).toBe('/app/attendance-v2/admin/ordinary-payroll-setup/'+id+'/review');
  expect(setupTaskUrl(payroll)).toBe('/app/attendance-v2/admin/ordinary-payroll-setup/'+id);
 });
 it('does not display or request payroll while payroll setup disabled',async()=>{
  const p=ports();p.payrollPermitted.mockReturnValue(false);
  expect((await readSetupTaskInbox(p))?.tasks).toEqual([manual]);
  expect(p.readPage).toHaveBeenLastCalledWith(org,false,null);
  p.readPage.mockClear();expect(await readSetupTaskInbox(p,{id,kind:'payroll-setup',stage:'apply'})).toBeNull();
  expect(p.readPage).not.toHaveBeenCalled();p.readPage.mockResolvedValue({status:'ready',tasks:[payroll],next:null});
  expect(await readSetupTaskInbox(p)).toBeNull();
 });
 it('denies native payload with unauthorized fields or changed actor/session/stage',async()=>{
  const p=ports();p.readPage.mockResolvedValue({status:'ready',tasks:[{...manual,hourlyYen:123}],next:null});
  expect(await readSetupTaskInbox(p)).toBeNull();
  p.readPage.mockResolvedValueOnce(ok).mockResolvedValueOnce({status:'ready',tasks:[{...manual,stage:'apply'}],next:null});
  expect(await readSetupTaskInbox(p)).toBeNull();
  p.readPage.mockResolvedValue(ok);p.readWorkspace.mockResolvedValueOnce(ws).mockResolvedValueOnce(ws).mockResolvedValueOnce({...ws,sessionId:'59000000-0000-4000-8000-000000000092'});
  expect(await readSetupTaskInbox(p)).toBeNull();
 });
 it('requires continuation to be last admitted current card',async()=>{
  const p=ports(),cards=Array.from({length:20},(_,i)=>({...manual,decisionId:'51000000-0000-4000-8000-'+String(100+i).padStart(12,'0')}));
  const next={id:cards[19].decisionId,kind:manual.kind,stage:manual.stage};
  p.readPage.mockResolvedValue({status:'ready',tasks:cards,next});
  expect((await readSetupTaskInbox(p))?.next).toEqual(next);
  p.readPage.mockResolvedValue({status:'ready',tasks:cards,next:{...next,id}});
  expect(await readSetupTaskInbox(p)).toBeNull();
  expect(parseSetupTaskCursor(id,undefined,'review')).toBeUndefined();
  p.readPage.mockResolvedValue({status:'ready',tasks:[],next:null});
  expect((await readSetupTaskInbox(p,next))?.tasks).toEqual([]);
 });
});
