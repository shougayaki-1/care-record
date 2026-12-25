import {describe,it,expect,vi} from 'vitest';
import {readWorkerBindingTasks,readWorkerBindingCase,confirmWorkerBinding} from './workerBindingWeb';
vi.mock('server-only',()=>({}));
const org='59000000-0000-4000-8000-000000000001',actor='59000000-0000-4000-8000-000000000002',session='59000000-0000-4000-8000-000000000003',caseId='59000000-0000-4000-8000-000000000004',reviewId='59000000-0000-4000-8000-000000000005';
const w={organizationId:org,actorId:actor,sessionId:session};
const card={status:'ready',caseId,stage:'review',action:'issue',workerLabel:'合成職員',officeLabel:'合成事業所',from:'2026-07-01',until:'2026-09-01',expiresAt:'2999-01-01T10:00:00Z',canReauthenticateWithPassword:true};
const ticket={...card,reviewId};
const make=()=>({permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>w),readPage:vi.fn(async():Promise<unknown>=>({status:'ready',tasks:[card],next:null})),
 readCase:vi.fn(async():Promise<unknown>=>ticket),proof:vi.fn(async()=>'x'.repeat(43)),review:vi.fn(async():Promise<unknown>=>({status:'confirmed'})),apply:vi.fn(async():Promise<unknown>=>({status:'applied'}))});
const form=()=>{const f=new FormData();f.set('intent','worker-binding-confirm');f.set('password','synthetic');return f;};
describe('worker binding authorized workflow',()=>{
 it('OFF does not read, valid scoped task displays no private material',async()=>{const p=make();p.permitted.mockReturnValue(false);expect(await readWorkerBindingTasks(p)).toBeNull();expect(p.readPage).not.toHaveBeenCalled();p.permitted.mockReturnValue(true);expect((await readWorkerBindingTasks(p))?.tasks).toEqual([card]);p.readPage.mockResolvedValue({status:'ready',tasks:[{...card,sourceBasisId:caseId}],next:null});expect(await readWorkerBindingTasks(p)).toBeNull();});
 it('only stage-correct one-shot confirmation with exact workspace',async()=>{const p=make(),r=await readWorkerBindingCase(p,caseId);expect(r).not.toBeNull();expect(await confirmWorkerBinding(p,r!.pin,'idle',form())).toBe('confirmed');expect(p.review).toHaveBeenCalledTimes(1);expect(p.review).toHaveBeenCalledWith({organizationId:org,caseId,reviewId},'x'.repeat(43));expect(p.apply).not.toHaveBeenCalled();expect(await confirmWorkerBinding(p,r!.pin,'confirmed',form())).toBe('confirmed');expect(p.review).toHaveBeenCalledTimes(1);});
 it('real current session switch during proof holds before write',async()=>{const p=make(),r=await readWorkerBindingCase(p,caseId);p.proof.mockImplementationOnce(async()=>{p.readWorkspace.mockResolvedValue({...w,sessionId:'59000000-0000-4000-8000-000000000006'});return 'x'.repeat(43);});expect(await confirmWorkerBinding(p,r!.pin,'idle',form())).toBe('held');expect(p.review).not.toHaveBeenCalled();});
 it('write uncertainty is not automatically resent, wrong stage denied',async()=>{const p=make(),r=await readWorkerBindingCase(p,caseId);p.review.mockRejectedValueOnce(new Error('unknown'));expect(await confirmWorkerBinding(p,r!.pin,'idle',form())).toBe('unknown');expect(await confirmWorkerBinding(p,r!.pin,'unknown',form())).toBe('unknown');expect(p.review).toHaveBeenCalledTimes(1);p.readCase.mockResolvedValue({...ticket,stage:'apply'});expect(await readWorkerBindingCase(p,caseId)).toBeNull();});
});
