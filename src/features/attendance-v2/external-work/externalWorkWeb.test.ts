import { describe,expect,it,vi } from 'vitest';
import { readOwnExternalWork,readReviewExternalWork,submitOwnExternalWork,reviewExternalWork } from './externalWorkWeb';
vi.mock('server-only',()=>({}));
const id='57200000-0000-4000-8000-000000000001',actor='57200000-0000-4000-8000-000000000002',
 session='57200000-0000-4000-8000-000000000003',other='57200000-0000-4000-8000-000000000004',day='2026-08-01';
const scope={organizationId:id,actorId:actor,sessionId:session};
const own={status:'ready' as const,workDate:day,viewGrant:40,submitGrant:41,mode:1,current:null,previousConfirmed:null};
const declaration={id:other,kind:'no-external-work',intervals:[],status:'pending',reason:null};
const reviews={status:'ready',workDate:day,tasks:[{workerLabel:'合成職員',grant:42,mode:1,declaration}]};
const cmd={requestId:other,kind:'no-external-work',reason:'initial',attest:true,intervals:[]};
function ports(){return {permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>scope),
 readOwn:vi.fn<()=>Promise<unknown>>(async()=>own),readReview:vi.fn<()=>Promise<unknown>>(async()=>reviews),
 submit:vi.fn<()=>Promise<unknown>>(async()=>({status:'submitted',workDate:day,id:other})),
 review:vi.fn<()=>Promise<unknown>>(async()=>({status:'confirmed',workDate:day,id:other}))};}
describe('external declaration Web admission/pins',()=>{
 it('uses separate own view and submit grant and expected current head',async()=>{
  const p=ports(),pin=await readOwnExternalWork(day,p);expect(pin).not.toBeNull();
  expect(await submitOwnExternalWork(pin!,cmd,p)).toBe('submitted');
  expect(p.submit).toHaveBeenCalledOnce();
  expect(p.submit).toHaveBeenCalledWith(expect.objectContaining({organizationId:id,date:day,viewGrant:40,submitGrant:41,expectedHead:null,kind:'no-external-work'}));
 });
 it('no submit permission and no last selected scope prevent writes',async()=>{
  const p=ports();p.readOwn.mockResolvedValue({...own,submitGrant:null});
  const pin=await readOwnExternalWork(day,p);expect(pin).not.toBeNull();
  expect(await submitOwnExternalWork(pin!,cmd,p)).toBe('held');expect(p.submit).not.toHaveBeenCalled();
  p.readWorkspace.mockResolvedValue({...scope,sessionId:'invalid'});
  expect(await readOwnExternalWork(day,p)).toBeNull();
 });
 it('exact session, date, head, grant and mode re-read before dispatch',async()=>{
  const p=ports(),pin=await readOwnExternalWork(day,p);p.readOwn.mockResolvedValue({...own,submitGrant:44});
  expect(await submitOwnExternalWork(pin!,cmd,p)).toBe('changed');expect(p.submit).not.toHaveBeenCalled();
  p.readOwn.mockResolvedValue(own);
  p.readWorkspace.mockResolvedValue({...scope,sessionId:other});
  expect(await submitOwnExternalWork(pin!,cmd,p)).toBe('denied');expect(p.submit).not.toHaveBeenCalled();
 });
 it('withholds a changed second projection even on the same workspace',async()=>{
  const p=ports();
  p.readOwn.mockResolvedValueOnce(own).mockResolvedValueOnce({...own,submitGrant:44});
  expect(await readOwnExternalWork(day,p)).toBeNull();
  p.readReview.mockResolvedValueOnce(reviews).mockResolvedValueOnce({...reviews,tasks:[]});
  expect(await readReviewExternalWork(day,p)).toBeNull();
 });
 it('withholds a changed active session during disclosure',async()=>{
  const p=ports();
  p.readWorkspace.mockResolvedValueOnce(scope).mockResolvedValueOnce(scope).mockResolvedValueOnce({...scope,sessionId:other});
  expect(await readOwnExternalWork(day,p)).toBeNull();
 });
 it('unknown dispatch is never retried by this boundary',async()=>{
  const p=ports(),pin=await readOwnExternalWork(day,p);p.submit.mockRejectedValueOnce(Error('secret'));
  expect(await submitOwnExternalWork(pin!,cmd,p)).toBe('unknown');expect(p.submit).toHaveBeenCalledOnce();
 });
 it('review task must match previously admitted declaration and role',async()=>{
  const p=ports(),read=await readReviewExternalWork(day,p);expect(read).not.toBeNull();
  const pin={context:read!.context,date:day,task:read!.tasks[0]};
  expect(await reviewExternalWork(pin,{requestId:other,action:'confirmed',reason:null},p)).toBe('confirmed');
  expect(p.review).toHaveBeenCalledOnce();
  p.readReview.mockResolvedValue({status:'ready',workDate:day,tasks:[]});
  expect(await reviewExternalWork(pin,{requestId:other,action:'confirmed',reason:null},p)).toBe('changed');
  expect(p.review).toHaveBeenCalledTimes(1);
 });
 it('strict DTO cannot deliver arbitrary employer or source facts',async()=>{
  const p=ports();p.readOwn.mockResolvedValue({...own,otherEmployer:'hidden'});
  expect(await readOwnExternalWork(day,p)).toBeNull();
  p.readReview.mockResolvedValue({...reviews,tasks:[{...reviews.tasks[0],personId:'hidden'}]});
  expect(await readReviewExternalWork(day,p)).toBeNull();
 });
});
