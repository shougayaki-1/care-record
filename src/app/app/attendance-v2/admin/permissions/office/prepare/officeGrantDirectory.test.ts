import {describe,expect,it,vi} from 'vitest';
import {parseOfficeDirectorySelection,readOfficeGrantDirectory,prepareOfficeGrantFromDirectory} from './officeGrantDirectory';
vi.mock('server-only',()=>({}));
const org='51000000-0000-4000-8000-000000000001',actor='51000000-0000-4000-8000-000000000002',id='51000000-0000-4000-8000-000000000003',
 staff='51000000-0000-4000-8000-000000000004',worker='51000000-0000-4000-8000-000000000005';
const ws={organizationId:org,actorId:actor,sessionId:'59000000-0000-4000-8000-000000000091'};
const office={officeId:id,officeLabel:'合成事業所',issuerVersion:1,bindingVersion:2,modeVersion:3,minFrom:'2026-07-01',maxUntil:'2026-08-15'};
const target={staffId:staff,actorId:worker,label:'合成職員',assignmentVersion:4,accountVersion:5,authorityVersion:1,incidentVersion:null};
const ready={status:'ready',office,targets:[target],next:null};
function ports(){return {permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>ws),readPage:vi.fn(async():Promise<unknown>=>ready),
 prepare:vi.fn(async():Promise<unknown>=>({status:'prepared',caseId:id}))};}
function form(){const f=new FormData();f.set('intent','prepare-grant');f.set('permission','configure-office-settings');f.set('validFrom','2026-07-01');f.set('validUntil','2026-08-10');f.set('reason','合成確認');return f;}
describe('office grant preparation directory',()=>{
 it('OFF no fetch; root only admitted offices',async()=>{
  const p=ports();p.permitted.mockReturnValue(false);expect(await readOfficeGrantDirectory(p)).toBeNull();expect(p.readPage).not.toHaveBeenCalled();
  p.permitted.mockReturnValue(true);p.readPage.mockResolvedValue({status:'offices',offices:[office]});
  expect((await readOfficeGrantDirectory(p))?.page.status).toBe('offices');
 });
 it('passes exact current pins, dates, one explicit permission only',async()=>{
  const p=ports(),pin=await readOfficeGrantDirectory(p,id),f=form();f.set('targetStaffId',actor);
  expect(await prepareOfficeGrantFromDirectory(p,pin!.workspace,office,target,null,{status:'idle'},f)).toEqual({status:'prepared',caseId:id});
  expect(p.prepare).toHaveBeenCalledExactlyOnceWith(org,office,target,{permission:'configure-office-settings',validFrom:'2026-07-01',validUntil:'2026-08-10',reason:'合成確認'});
 });
 it('denies stale mode, target version, past or out-of-scope period',async()=>{
  const p=ports(),pin=await readOfficeGrantDirectory(p,id);
  p.readPage.mockResolvedValue({...ready,office:{...office,modeVersion:9}});
  expect(await prepareOfficeGrantFromDirectory(p,pin!.workspace,office,target,null,{status:'idle'},form())).toEqual({status:'held'});
  p.readPage.mockResolvedValue({...ready,targets:[{...target,authorityVersion:2}]});
  expect(await prepareOfficeGrantFromDirectory(p,pin!.workspace,office,target,null,{status:'idle'},form())).toEqual({status:'held'});
  const f=form();f.set('validUntil','2026-08-16');
  expect(await prepareOfficeGrantFromDirectory(p,pin!.workspace,office,target,null,{status:'idle'},f)).toEqual({status:'held'});
  expect(p.prepare).not.toHaveBeenCalled();
 });
 it('denies malformed cursor and wrong office, raw data, session drift',async()=>{
  const p=ports();expect(parseOfficeDirectorySelection(undefined,staff)).toBeUndefined();
  p.readPage.mockResolvedValue({...ready,office:{...office,officeId:worker}});expect(await readOfficeGrantDirectory(p,id)).toBeNull();
  p.readPage.mockResolvedValue({...ready,targets:[{...target,email:'not allowed'}]});expect(await readOfficeGrantDirectory(p,id)).toBeNull();
  p.readPage.mockResolvedValue(ready);p.readWorkspace.mockResolvedValueOnce(ws).mockResolvedValueOnce(ws).mockResolvedValueOnce({...ws,sessionId:'59000000-0000-4000-8000-000000000092'});
  expect(await readOfficeGrantDirectory(p,id)).toBeNull();
 });
 it('keeps uncertain dispatch unknown, never repeats same form',async()=>{
  const p=ports(),pin=await readOfficeGrantDirectory(p,id);p.prepare.mockRejectedValueOnce(Error('unknown'));
  expect(await prepareOfficeGrantFromDirectory(p,pin!.workspace,office,target,null,{status:'idle'},form())).toEqual({status:'unknown'});
  expect(await prepareOfficeGrantFromDirectory(p,pin!.workspace,office,target,null,{status:'unknown'},form())).toEqual({status:'held'});
  expect(p.prepare).toHaveBeenCalledTimes(1);
 });
});
