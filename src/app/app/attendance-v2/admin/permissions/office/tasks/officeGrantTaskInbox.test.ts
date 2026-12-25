import {describe,expect,it,vi} from 'vitest';
import {parseOfficeGrantTaskCursor,readOfficeGrantTasks,officeGrantTaskUrl} from './officeGrantTaskInbox';
vi.mock('server-only',()=>({}));
const org='51000000-0000-4000-8000-000000000001',actor='51000000-0000-4000-8000-000000000002',id='51000000-0000-4000-8000-000000000003';
const ws={organizationId:org,actorId:actor,sessionId:'59000000-0000-4000-8000-000000000091'};
const task={id,stage:'review' as const,officeLabel:'合成事業所',recipientLabel:'合成職員',permission:'configure-office-settings' as const,
 action:'issue' as const,from:'2026-07-01',until:'2026-08-15',expiresAt:'2999-07-01T12:00:00Z'};
const ready={status:'ready',tasks:[task],next:null};
const ports=()=>({permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>ws),readPage:vi.fn(async():Promise<unknown>=>ready)});
describe('protected office grant task inbox',()=>{
 it('works only for the current admitted role and existing case screen',async()=>{
  const p=ports();p.permitted.mockReturnValue(false);expect(await readOfficeGrantTasks(p)).toBeNull();expect(p.readPage).not.toHaveBeenCalled();
  p.permitted.mockReturnValue(true);expect((await readOfficeGrantTasks(p))?.tasks).toEqual([task]);expect(p.readPage).toHaveBeenLastCalledWith(org,null);
  expect(officeGrantTaskUrl(task)).toBe('/app/attendance-v2/admin/permissions/office/'+id);
 });
 it('accepts scoped revoke but does not show protected fields or changed stage',async()=>{
  const p=ports();p.readPage.mockResolvedValue({status:'ready',tasks:[{...task,stage:'apply',action:'revoke-grant'}],next:null});
  expect((await readOfficeGrantTasks(p))?.tasks[0].action).toBe('revoke-grant');
  p.readPage.mockResolvedValue({status:'ready',tasks:[{...task,documentRef:id}],next:null});expect(await readOfficeGrantTasks(p)).toBeNull();
  p.readPage.mockResolvedValueOnce(ready).mockResolvedValueOnce({status:'ready',tasks:[{...task,stage:'apply'}],next:null});
  expect(await readOfficeGrantTasks(p)).toBeNull();
 });
 it('rechecks expiry and final workspace',async()=>{
  const p=ports();p.readPage.mockResolvedValue({status:'ready',tasks:[{...task,expiresAt:'2000-01-01T00:00:00Z'}],next:null});expect(await readOfficeGrantTasks(p)).toBeNull();
  p.readPage.mockResolvedValue(ready);p.readWorkspace.mockResolvedValueOnce(ws).mockResolvedValueOnce(ws).mockResolvedValueOnce({...ws,sessionId:'59000000-0000-4000-8000-000000000092'});expect(await readOfficeGrantTasks(p)).toBeNull();
 });
 it('only the twentieth admitted task becomes a continuation, malformed/raw cursor denied',async()=>{
  const p=ports(),cards=Array.from({length:20},(_,i)=>({...task,id:'51000000-0000-4000-8000-'+String(100+i).padStart(12,'0')}));
  const next={id:cards[19].id,stage:task.stage};
  p.readPage.mockResolvedValue({status:'ready',tasks:cards,next});expect((await readOfficeGrantTasks(p))?.next).toEqual(next);
  p.readPage.mockResolvedValue({status:'ready',tasks:cards,next:{...next,id}});expect(await readOfficeGrantTasks(p)).toBeNull();
  expect(parseOfficeGrantTaskCursor(id,undefined)).toBeUndefined();p.readPage.mockResolvedValue({status:'ready',tasks:[],next:null});
  expect((await readOfficeGrantTasks(p,next))?.tasks).toEqual([]);
 });
});
