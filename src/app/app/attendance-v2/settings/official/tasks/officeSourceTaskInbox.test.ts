import {describe,expect,it,vi} from 'vitest';
import {parseOfficeSourceCursor,readOfficeSourceTasks,startOfficeSourceTask,officeSourceDecisionUrl} from './officeSourceTaskInbox';
vi.mock('server-only',()=>({}));
const org='28400000-0000-4000-8000-000000000001',actor='28400000-0000-4000-8000-000000000002',id='28400000-0000-4000-8000-000000000003';
const ws={organizationId:org,actorId:actor,sessionId:'59000000-0000-4000-8000-000000000091'};
const card={id,stage:'start' as const,officeLabel:'合成事業所',source:'manual' as const,from:'2026-08-01',until:'2026-08-10',expiresAt:'2999-07-01T12:00:00Z'};
const ready={status:'ready',tasks:[card],next:null};
function ports(){return {permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>ws),
 readPage:vi.fn(async():Promise<unknown>=>ready),start:vi.fn(async():Promise<unknown>=>({status:'started'}))};}
function form(){const f=new FormData();f.set('intent','start-office-source');return f;}
describe('formal office source protected intake',()=>{
 it('performs no reads OFF; accepts a real card and exact review link only',async()=>{
  const p=ports();p.permitted.mockReturnValue(false);expect(await readOfficeSourceTasks(p)).toBeNull();expect(p.readPage).not.toHaveBeenCalled();
  p.permitted.mockReturnValue(true);expect((await readOfficeSourceTasks(p))?.tasks).toEqual([card]);
  expect(officeSourceDecisionUrl(org,{...card,stage:'approve'})).toBe('/app/attendance-v2/settings/official/review/'+id+'?organizationId='+org);
 });
 it('starts only the pinned current offer, ignoring browser-injected input',async()=>{
  const p=ports(),pin=await readOfficeSourceTasks(p),f=form();f.set('source','clock');f.set('id',actor);
  expect(await startOfficeSourceTask(p,pin!.workspace,card,null,'idle',f)).toBe('started');
  expect(p.start).toHaveBeenCalledExactlyOnceWith(org,id);
  expect(await startOfficeSourceTask(p,pin!.workspace,card,null,'started',f)).toBe('held');
  expect(p.start).toHaveBeenCalledTimes(1);
 });
 it('holds changed role/stage or extra authority fields before dispatch',async()=>{
  const p=ports(),pin=await readOfficeSourceTasks(p);
  p.readPage.mockResolvedValue({status:'ready',tasks:[{...card,stage:'approve'}],next:null});
  expect(await startOfficeSourceTask(p,pin!.workspace,card,null,'idle',form())).toBe('held');expect(p.start).not.toHaveBeenCalled();
  p.readPage.mockResolvedValue({status:'ready',tasks:[{...card,approvalBasisId:actor}],next:null});
  expect(await readOfficeSourceTasks(p)).toBeNull();
 });
 it('honors final session and uncertain outcome, no repeat',async()=>{
  const p=ports(),pin=await readOfficeSourceTasks(p);p.start.mockImplementationOnce(async()=>{p.readWorkspace.mockResolvedValue({...ws,sessionId:'59000000-0000-4000-8000-000000000092'});return{status:'started'};});
  expect(await startOfficeSourceTask(p,pin!.workspace,card,null,'idle',form())).toBe('unknown');
  expect(await startOfficeSourceTask(p,pin!.workspace,card,null,'unknown',form())).toBe('held');expect(p.start).toHaveBeenCalledTimes(1);
 });
 it('validates admitted last row cursor and refuses malformed/changed page',async()=>{
  const p=ports(),cards=Array.from({length:20},(_,i)=>({...card,id:'28400000-0000-4000-8000-'+String(100+i).padStart(12,'0')}));
  const next={id:cards[19].id,stage:card.stage};p.readPage.mockResolvedValue({status:'ready',tasks:cards,next});
  expect((await readOfficeSourceTasks(p))?.next).toEqual(next);
  p.readPage.mockResolvedValue({status:'ready',tasks:cards,next:{...next,id}});
  expect(await readOfficeSourceTasks(p)).toBeNull();expect(parseOfficeSourceCursor(id,undefined)).toBeUndefined();
  p.readPage.mockResolvedValue({status:'ready',tasks:[],next:null});expect((await readOfficeSourceTasks(p,next))?.tasks).toEqual([]);
 });
});
