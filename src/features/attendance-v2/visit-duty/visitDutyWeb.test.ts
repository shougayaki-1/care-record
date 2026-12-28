import {describe,expect,it,vi} from 'vitest';
import {visitDutyWeb,type VisitDutyPorts} from './visitDutyWeb';
import {readVisitReviewAdmission} from './visitDutyPorts';
import {pinWorkspace} from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import {visitDutySourceCovered,visitDutySubmitCommand,parseVisitDutyClock,formatVisitDutyClock} from './visitDutyContract';
const rpc=vi.hoisted(()=>vi.fn());
vi.mock('@/utils/supabase/auth',()=>({createSessionClient:async()=>({rpc})}));
const id=(n:number)=>`a0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const w={organizationId:id(1),actorId:id(2),sessionId:id(3)};
const date='2026-06-10',sourcePin='a'.repeat(64);
const src={status:'observed',revisionPin:sourcePin,intervals:[{startSecond:32400,endSecond:36000},{startSecond:33000,endSecond:35000}]};
const intervals=[{kind:'work',category:'service',startSecond:32400,endSecond:36000},
 {kind:'work',category:'travel',startSecond:36000,endSecond:36600},
 {kind:'break',category:'break',startSecond:36600,endSecond:37200},
 {kind:'work',category:'internal',startSecond:37200,endSecond:38000}] as const;
const declaration={kind:'work',intervals,complete:true} as const;
const curr={id:id(4),revision:1,...declaration,status:'pending',sourcePin,eligibleForConfirmation:true,reviewReason:null};
const own={status:'ready',workDate:date,modeVersion:1,viewGrant:2,submitGrant:3,source:src,current:null,previousConfirmed:null};
const task={workerLabel:'合成職員',grantVersion:4,modeVersion:1,source:src,current:curr};
const admin={status:'ready',workDate:date,tasks:[task],next:null};
function create(){
 let enabled=true;
 const p={
  permitted:()=>enabled,workspace:vi.fn(async()=>w as unknown),
  navigation:vi.fn(async()=>({status:'ready',ownDate:date,adminDate:date}) as unknown),
  readOwn:vi.fn(async()=>own as unknown),readAdmin:vi.fn(async()=>admin as unknown),
  submit:vi.fn(async()=>({status:'submitted',workDate:date,id:id(5)}) as unknown),
  review:vi.fn(async()=>({status:'confirmed',workDate:date,id:id(4)}) as unknown),
 } satisfies VisitDutyPorts;
 return {p,web:visitDutyWeb(p),off:()=>{enabled=false;}};
}
const cmd={requestId:id(9),...declaration};
describe('visit duty explicit classification and current native admission',()=>{
 it('exposes only the date of a stable actionable independent review to a closing ticket',async()=>{
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  try{
   const expected=pinWorkspace(w),workspace=async()=>w;
   // A single remaining declaration is discoverable directly by day even
   // if it is the reviewer's 41st assignment. Never expose its label here.
   rpc.mockResolvedValue({data:{...admin,tasks:[{...task,grantVersion:41,current:{...curr,id:id(41)}}]}});
   expect(await readVisitReviewAdmission(date,expected,workspace)).toBe(date);
   expect(rpc.mock.calls).toEqual(Array(2).fill(['read_attendance_v2_visit_duty_review_page',{
    p_organization_id:w.organizationId,p_work_date:date,
   }]));
   expect(await readVisitReviewAdmission(date,'another-session',workspace)).toBeUndefined();
   rpc.mockResolvedValueOnce({data:admin}).mockResolvedValueOnce({data:{status:'denied'}});
   expect(await readVisitReviewAdmission(date,expected,workspace)).toBeUndefined();
   rpc.mockResolvedValue({data:{...admin,tasks:[{...task,current:{...curr,status:'confirmed',eligibleForConfirmation:false}}]}});
   expect(await readVisitReviewAdmission(date,expected,workspace)).toBeUndefined();
   rpc.mockClear();
   expect(await readVisitReviewAdmission(date,expected,async()=>null)).toBeUndefined();
   expect(rpc).not.toHaveBeenCalled();
  }finally{vi.unstubAllEnvs();rpc.mockReset();}
 });
 it('rejects malformed, legacy, repeated or incomplete pages instead of implying completion',async()=>{
  const {p,web}=create(),after='b'.repeat(64);
  for(const invalid of [null,'',after.toUpperCase(),[after],after+'0']){
   expect(await web.readAdmin(date,invalid)).toBeNull();
  }
  expect(await web.readAdmin(undefined,after)).toBeNull();
  expect(p.readAdmin).not.toHaveBeenCalled();expect(p.navigation).not.toHaveBeenCalled();
  const tasks=Array.from({length:20},(_,i)=>({...task,grantVersion:i+10,current:{...curr,id:id(10+i)}}));
  for(const invalid of [
   {...admin,next:undefined},{...admin,next:after},{...admin,tasks,next:after},{...admin,tasks,next:'short'},
   {...admin,tasks:[...tasks,task]}, {...admin,tasks:[task,{...task,grantVersion:6}]},
   {...admin,tasks:[task,{...task,current:{...curr,id:id(8)}}]}, {...admin,total:41},
   {status:'held'},
  ]){
   p.readAdmin.mockResolvedValue(invalid);expect(await web.readAdmin(date,after)).toBeNull();
  }
  p.readAdmin.mockResolvedValueOnce({...admin,tasks,next:'c'.repeat(64)}).mockResolvedValueOnce({...admin,tasks});
  expect(await web.readAdmin(date,after)).toBeNull();
 });
 it('stops a continued review on grant or source drift, expired position or revocation during readback',async()=>{
  const {p,web}=create(),after='b'.repeat(64);
  const pin=(await web.readAdmin(date,after))?.tasks[0].pin;if(!pin)throw Error('fixture');
  const confirm={requestId:id(9),outcome:'confirmed',reason:null};
  for(const changed of [{...task,grantVersion:8},{...task,source:{...src,revisionPin:'d'.repeat(64)}}]){
   p.readAdmin.mockResolvedValue({...admin,tasks:[changed]});expect(await web.review(pin,confirm)).toBe('changed');
  }
  p.readAdmin.mockResolvedValueOnce(admin).mockResolvedValue({status:'denied'});
  expect(await web.review(pin,confirm)).toBe('denied');
  expect(await web.review(pin,confirm)).toBe('denied');
  expect(p.review).not.toHaveBeenCalled();
  expect(p.readAdmin).toHaveBeenLastCalledWith({organizationId:w.organizationId,workDate:date,after});
 });
 it('OFF avoids all scope/data reads; invalid dates not admitted',async()=>{
  const x=create();x.off();expect(await x.web.readOwn()).toBeNull();expect(await x.web.readAdmin()).toBeNull();expect(await x.web.readNavigation()).toBeNull();
  expect(x.p.workspace).not.toHaveBeenCalled();const y=create();expect(await y.web.readOwn('invalid')).toBeNull();expect(y.p.readOwn).not.toHaveBeenCalled();
 });
 it('normal clock seconds and explicit midnight; no rounding, no default',()=>{
  expect(parseVisitDutyClock('',false)).toBeNull();expect(parseVisitDutyClock('24:00:00',false)).toBeNull();
  expect(parseVisitDutyClock('24:00:00',true)).toBe(86400);expect(formatVisitDutyClock(86400)).toBe('24:00:00');
  expect(parseVisitDutyClock('09:00:01',false)).toBe(32401);
 });
 it('overlap not merged; complete contiguous vs partial explicit gap',()=>{
  expect(visitDutySubmitCommand.safeParse(cmd).success).toBe(true);
  const gap=[intervals[0],intervals[3]];
  expect(visitDutySubmitCommand.safeParse({...cmd,intervals:gap,complete:false}).success).toBe(true);
  expect(visitDutySubmitCommand.safeParse({...cmd,intervals:gap,complete:true}).success).toBe(false);
  expect(visitDutySubmitCommand.safeParse({...cmd,intervals:[intervals[0],{...intervals[1],startSecond:35000}]}).success).toBe(false);
  expect(visitDutySubmitCommand.safeParse({...cmd,complete:false,intervals:[intervals[0],{...intervals[1],startSecond:35000}]}).success).toBe(true);
  expect(visitDutySubmitCommand.safeParse({...cmd,intervals:[{...intervals[0],category:'break'}]}).success).toBe(false);
 });
 it('source overlap retained but never yields a total; incomplete, partial or contradictory no-work cannot confirm',()=>{
  const parsed=visitDutySubmitCommand.parse(cmd);
  expect(visitDutySourceCovered({status:'observed',intervals:src.intervals},parsed)).toBe(true);
  expect(visitDutySourceCovered({status:'partial',intervals:src.intervals},parsed)).toBe(false);
  expect(visitDutySourceCovered({status:'observed',intervals:src.intervals},{kind:'no-work',intervals:[],complete:true})).toBe(false);
  expect(visitDutySourceCovered({status:'observed',intervals:[]},{kind:'no-work',intervals:[],complete:true})).toBe(true);
 });
 it('native pending contradictory overlap/all-break remain viewable; only eligible coherent day is confirmable',async()=>{
  const x=create();
  for(const rows of [[intervals[0],{...intervals[1],startSecond:35000}],[intervals[2]]]){
   x.p.readOwn.mockResolvedValue({...own,current:{...curr,intervals:rows,complete:false,eligibleForConfirmation:false}});
   expect((await x.web.readOwn(date))?.view.current?.intervals).toEqual(rows);
   x.p.readAdmin.mockResolvedValue({...admin,tasks:[{...task,current:{...curr,intervals:rows,complete:false,eligibleForConfirmation:false}}]});
   expect((await x.web.readAdmin(date))?.tasks[0].view.canConfirm).toBe(false);
  }
  const y=visitDutySubmitCommand.parse({...cmd,intervals:[{...intervals[0],startSecond:0}]});
  expect(visitDutySourceCovered({status:'observed',intervals:src.intervals},y)).toBe(false);
  const unsupported=visitDutySubmitCommand.parse({...cmd,intervals:[{...intervals[0],endSecond:37000}]});
  expect(visitDutySourceCovered({status:'observed',intervals:src.intervals},unsupported)).toBe(false);
 });
 it('root navigation rechecks actual current role after legacy barrier without exposing IDs',async()=>{
  const x=create();const v=await x.web.readNavigation(async()=>{});
  expect(v).toEqual({workspace:w,ownDate:date,adminDate:date});expect(x.p.navigation).toHaveBeenCalledTimes(2);
  const y=create();expect(await y.web.readNavigation(async()=>{y.p.navigation.mockResolvedValue({status:'ready',ownDate:null,adminDate:date});})).toBeNull();
  const z=create();expect(await z.web.readNavigation(async()=>{z.p.workspace.mockResolvedValue({...w,sessionId:id(7)});})).toBeNull();
 });
 it('default navigation scope cannot cross into another workspace; direct authorized read twice projects no native pin',async()=>{
  const x=create();const v=await x.web.readOwn();expect(v?.view.source.intervals).toEqual(src.intervals);
  expect(JSON.stringify(v?.view)).not.toContain(sourcePin);expect(x.p.readOwn).toHaveBeenCalledTimes(2);
  const y=create();y.p.navigation.mockImplementationOnce(async()=>{y.p.workspace.mockResolvedValue({...w,actorId:id(8)});return {status:'ready',ownDate:date,adminDate:null};});
  expect(await y.web.readOwn()).toBeNull();expect(y.p.readOwn).not.toHaveBeenCalled();
 });
 it('a sealed month can keep the pending visit visible while withholding a second submission',async()=>{
  const x=create(),v=await x.web.readOwn(date);if(!v?.pin)throw Error('fixture');
  x.p.readOwn.mockResolvedValue({...own,current:curr,heldForReseal:true,submitGrant:null});
  expect(await x.web.readOwn(date)).toMatchObject({view:{heldForReseal:true,canSubmit:false,current:{status:'pending'}},pin:null});
  expect(await x.web.submit(v.pin,cmd)).toBe('changed');
  x.p.readOwn.mockResolvedValue({...own,heldForReseal:true});
  expect(await x.web.readOwn(date)).toBeNull();
  expect(x.p.submit).not.toHaveBeenCalled();
 });
 it('initial submit pins native current reference, no raw source IDs in client input, once',async()=>{
  const x=create(),v=await x.web.readOwn(date);if(!v?.pin)throw Error('fixture');
  expect(await x.web.submit(v.pin,cmd)).toBe('submitted');
  expect(x.p.submit).toHaveBeenCalledWith({organizationId:w.organizationId,workDate:date,modeVersion:1,viewGrant:2,submitGrant:3,expectedHead:null,expectedSourcePin:sourcePin,command:cmd,reason:'initial'});
  expect(x.p.submit).toHaveBeenCalledTimes(1);
 });
 it('new correction binds exact current head; unchanged confirmed submission and later source mutation blocked',async()=>{
  const x=create();x.p.readOwn.mockResolvedValue({...own,current:{...curr,status:'confirmed',eligibleForConfirmation:false}});
  const v=await x.web.readOwn(date);if(!v?.pin)throw Error('fixture');
  expect(await x.web.submit(v.pin,cmd)).toBe('held');expect(x.p.submit).not.toHaveBeenCalled();
  const correction={...cmd,complete:false};expect(await x.web.submit(v.pin,correction)).toBe('submitted');
  expect(x.p.submit).toHaveBeenCalledWith(expect.objectContaining({expectedHead:id(4),reason:'correction'}));
  x.p.readOwn.mockResolvedValue({...own,source:{...src,revisionPin:'b'.repeat(64)}});
  expect(await x.web.submit(v.pin,correction)).toBe('changed');expect(x.p.submit).toHaveBeenCalledTimes(1);
 });
 it('explicit no-work contradictory to visits is still pending submission, never confirmation',async()=>{
  const x=create(),v=await x.web.readOwn(date);if(!v?.pin)throw Error('fixture');
  expect(await x.web.submit(v.pin,{requestId:id(9),kind:'no-work',intervals:[],complete:true})).toBe('submitted');
  x.p.readAdmin.mockResolvedValue({...admin,tasks:[{...task,current:{...curr,kind:'no-work',intervals:[],eligibleForConfirmation:false}}]});
  const q=await x.web.readAdmin(date);expect(q?.tasks[0].view.canConfirm).toBe(false);expect(q?.tasks[0].view.canReturn).toBe(true);
 });
 it.each([1,2])('stops the batch on denied admin read %i before dispatch',async read=>{
  const x=create(),a=await x.web.readAdmin(date);if(!a?.tasks[0].pin)throw Error('fixture');
  if(read===2)x.p.readAdmin.mockResolvedValueOnce(admin);
  x.p.readAdmin.mockResolvedValueOnce({status:'denied'});
  expect(await x.web.review(a.tasks[0].pin,{requestId:id(9),outcome:'confirmed',reason:null})).toBe('denied');
  expect(x.p.review).not.toHaveBeenCalled();
 });
 it('independent reviewer native current pin; only complete supported submission can confirm',async()=>{
  const x=create(),a=await x.web.readAdmin(date);if(!a?.tasks[0].pin)throw Error('fixture');
  expect(a.tasks[0].view.canConfirm).toBe(true);expect(JSON.stringify(a.tasks[0].view)).not.toContain(sourcePin);
  expect(await x.web.review(a.tasks[0].pin,{requestId:id(9),outcome:'confirmed',reason:null})).toBe('confirmed');
  expect(x.p.review).toHaveBeenCalledWith(expect.objectContaining({declarationId:id(4),grantVersion:4,expectedSourcePin:sourcePin}));
 });
 it('stale unreviewed only permits source-changed return; late status drift prevents write',async()=>{
  const x=create();x.p.readAdmin.mockResolvedValue({...admin,tasks:[{...task,current:{...curr,status:'stale',eligibleForConfirmation:false,sourcePin:'c'.repeat(64)}}]});
  const a=await x.web.readAdmin(date);if(!a?.tasks[0].pin)throw Error('fixture');
  expect(a.tasks[0].view.canConfirm).toBe(false);
  expect(await x.web.review(a.tasks[0].pin,{requestId:id(9),outcome:'confirmed',reason:null})).toBe('held');
  expect(await x.web.review(a.tasks[0].pin,{requestId:id(9),outcome:'returned',reason:'incomplete'})).toBe('held');
  x.p.review.mockResolvedValue({status:'returned',workDate:date,id:id(4)});
  expect(await x.web.review(a.tasks[0].pin,{requestId:id(9),outcome:'returned',reason:'source-changed'})).toBe('returned');
  x.p.readAdmin.mockResolvedValue({...admin,tasks:[]});
  expect(await x.web.review(a.tasks[0].pin,{requestId:id(9),outcome:'returned',reason:'source-changed'})).toBe('changed');
  expect(x.p.review).toHaveBeenCalledTimes(1);
 });
 it('transport unknown produces one dispatch, no automatic retry',async()=>{
  const x=create(),v=await x.web.readOwn(date);if(!v?.pin)throw Error('fixture');
  x.p.submit.mockRejectedValue(Error('timeout'));
  expect(await x.web.submit(v.pin,cmd)).toBe('unknown');expect(x.p.submit).toHaveBeenCalledTimes(1);
 });
});

it('revalidates each daily review pin independently after prior success and a concurrent change',async()=>{
 const x=create();
 const second={...task,grantVersion:5,workerLabel:'合成職員二',current:{...curr,id:id(5)}};
 const third={...task,grantVersion:6,workerLabel:'合成職員三',current:{...curr,id:id(6)}};
 x.p.readAdmin.mockResolvedValue({...admin,tasks:[task,second,third]});
 const admitted=await x.web.readAdmin(date);
 if(!admitted)throw Error('fixture');
 const confirm=(index:number)=>{
  const pin=admitted.tasks[index].pin;
  if(!pin)throw Error('fixture');
  return x.web.review(pin,{requestId:id(10+index),outcome:'confirmed',reason:null});
 };
 expect(await confirm(0)).toBe('confirmed');
 x.p.readAdmin.mockResolvedValue({...admin,tasks:[{...second,grantVersion:7},third]});
 expect(await confirm(1)).toBe('changed');
 expect(x.p.review).toHaveBeenCalledTimes(1);
 x.p.review.mockResolvedValue({status:'confirmed',workDate:date,id:id(6)});
 expect(await confirm(2)).toBe('confirmed');
 expect(x.p.review).toHaveBeenCalledTimes(2);
 expect(x.p.review).toHaveBeenLastCalledWith(expect.objectContaining({declarationId:id(6),expectedSourcePin:sourcePin}));
});
