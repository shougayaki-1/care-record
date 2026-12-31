import {z} from 'zod';

export const visitDutyDate=z.iso.date().refine(d=>d>='1000-01-01'&&d<='9999-11-30');
export const visitDutyId=z.uuid().regex(/^[a-f0-9-]+$/u);
export const visitDutyPin=z.string().regex(/^[a-f0-9]{64}$/u);
export const visitDutyVersion=z.number().int().positive().safe();
const second=z.number().int().min(0).max(86400);
export const visitDutySpan=z.strictObject({startSecond:second,endSecond:second}).refine(r=>r.startSecond<r.endSecond);
export const workCategories=['service','internal','travel','training','preparation','waiting','other'] as const;
export const workCategory=z.enum(workCategories);
export const visitDutyCategory=z.enum([...workCategories,'break']);
export const visitDutyInterval=z.strictObject({kind:z.enum(['work','break']),category:visitDutyCategory,startSecond:second,endSecond:second})
 .refine(r=>r.startSecond<r.endSecond&&(r.kind==='break')===(r.category==='break'));
export type VisitDutyInterval=z.infer<typeof visitDutyInterval>;
export type VisitDutyCategory=z.infer<typeof visitDutyCategory>;
export type VisitDutySpan=z.infer<typeof visitDutySpan>;
export const visitDutyReason=z.enum(['incomplete','source-changed','classification-unclear']);
export type VisitDutyReviewReason=z.infer<typeof visitDutyReason>;
export const visitDutyStatus=z.enum(['pending','confirmed','returned','stale']);
// Exact native caps are coordinated with migrations 390–394 before publication.
export const maxVisitDutyIntervals=32;
export const maxVisitDutySourceIntervals=64;
export const maxVisitDutyTasks=40;
function ordered(rows:readonly VisitDutySpan[]){
 return rows.every((r,i)=>i===0||rows[i-1].startSecond<=r.startSecond);
}
export function contiguousDuty(rows:readonly VisitDutyInterval[]){
 return rows.length>0&&rows[0].kind==='work'&&rows.at(-1)?.kind==='work'&&rows.every((r,i)=>i===0||rows[i-1].endSecond===r.startSecond);
}
const declarationShape={kind:z.enum(['work','no-work']),intervals:z.array(visitDutyInterval).max(maxVisitDutyIntervals),complete:z.boolean()};
export const visitDutyDeclaration=z.strictObject(declarationShape).refine(d=>
 ordered(d.intervals)&&(d.kind==='no-work'?d.intervals.length===0:d.intervals.length>0));
export type VisitDutyDeclaration=z.infer<typeof visitDutyDeclaration>;
export const visitDutyRecord=z.strictObject({id:visitDutyId,revision:visitDutyVersion,...declarationShape,
 status:visitDutyStatus,sourcePin:visitDutyPin,eligibleForConfirmation:z.boolean(),reviewReason:visitDutyReason.nullable()})
 .refine(r=>visitDutyDeclaration.safeParse({kind:r.kind,intervals:r.intervals,complete:r.complete}).success&&
 (!r.eligibleForConfirmation||(r.complete&&r.status==='pending'&&(r.kind==='no-work'||(contiguousDuty(r.intervals)&&r.intervals[0].startSecond>0&&r.intervals.at(-1)!.endSecond<86400)))));
export type VisitDutyRecord=z.infer<typeof visitDutyRecord>;
const internalSpan=visitDutySpan.safeExtend({declaredSeconds:z.number().int().min(1).max(86400)});
export const visitDutySource=z.strictObject({status:z.enum(['observed','partial']),revisionPin:visitDutyPin,
 intervals:z.array(visitDutySpan).max(maxVisitDutySourceIntervals),
 internal:z.array(internalSpan).min(1).max(maxVisitDutySourceIntervals).optional()}).refine(s=>s.intervals.every((r,i)=>i===0||s.intervals[i-1].startSecond<=r.startSecond));
export type VisitDutySource=z.infer<typeof visitDutySource>;
const label=z.string().min(1).max(120).refine(s=>s===s.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s));
export const ownVisitDutyReply=z.strictObject({status:z.literal('ready'),workDate:visitDutyDate,modeVersion:visitDutyVersion,viewGrant:visitDutyVersion,
 submitGrant:visitDutyVersion.nullable(),source:visitDutySource,current:visitDutyRecord.nullable(),previousConfirmed:visitDutyRecord.nullable(),
 heldForReseal:z.literal(true).optional()}).refine(r=>!r.heldForReseal||r.submitGrant===null);
export const adminVisitDutyTask=z.strictObject({workerLabel:label,grantVersion:visitDutyVersion,modeVersion:visitDutyVersion,source:visitDutySource,current:visitDutyRecord});
export const adminVisitDutyReply=z.strictObject({status:z.literal('ready'),workDate:visitDutyDate,tasks:z.array(adminVisitDutyTask).max(maxVisitDutyTasks)})
 .refine(d=>new Set(d.tasks.map(r=>r.current.id)).size===d.tasks.length);
// #680 has its own contract. A legacy reply cannot imply the end of a page.
export const visitReviewCursor=visitDutyPin.length(64);
export const adminVisitDutyPage=adminVisitDutyReply.safeExtend({
 tasks:z.array(adminVisitDutyTask).max(20),next:visitReviewCursor.nullable(),
}).refine(d=>(d.next===null||d.tasks.length===20)&&
 new Set(d.tasks.map(r=>r.grantVersion)).size===d.tasks.length&&
 d.tasks.every(r=>r.current.status==='pending'||r.current.status==='stale'));
export const visitDutyNavigation=z.strictObject({status:z.literal('ready'),ownDate:visitDutyDate.nullable(),adminDate:visitDutyDate.nullable()});

export const extensionReason=z.enum(['extension','error','other']);
const extension=z.strictObject({startSecond:second,originalEnd:second,endSecond:second.max(86399),reason:extensionReason})
 .refine(x=>x.startSecond<x.originalEnd&&x.originalEnd<x.endSecond);
export const visitDutySubmitCommand=z.strictObject({requestId:visitDutyId,...declarationShape,
 extensions:z.array(extension).min(1).max(maxVisitDutyIntervals).optional()})
 .refine(r=>!r.extensions||(new Set(r.extensions.map(x=>x.startSecond)).size===r.extensions.length&&
  r.extensions.every(x=>r.intervals.some(i=>i.category==='service'&&i.startSecond===x.startSecond&&i.endSecond===x.endSecond))))
 .refine(r=>visitDutyDeclaration.safeParse({kind:r.kind,intervals:r.intervals,complete:r.complete}).success&&(!r.complete||r.kind==='no-work'||contiguousDuty(r.intervals)));
export type VisitDutySubmitCommand=z.infer<typeof visitDutySubmitCommand>;
export const visitDutyReviewCommand=z.discriminatedUnion('outcome',[
 z.strictObject({requestId:visitDutyId,outcome:z.literal('confirmed'),reason:z.null()}),
 z.strictObject({requestId:visitDutyId,outcome:z.literal('returned'),reason:visitDutyReason}),
]);
export type VisitDutyReviewCommand=z.infer<typeof visitDutyReviewCommand>;
export const visitDutyCategoryLabels:Readonly<Record<VisitDutyCategory,string>>={
 service:'提供サービス',internal:'内勤',travel:'業務としての移動',training:'研修',preparation:'準備',waiting:'業務上の待機',other:'その他の勤務',break:'休憩（業務から解放された時間）',
};
export const visitDutyReasonLabels:Readonly<Record<VisitDutyReviewReason,string>>={
 incomplete:'勤務区間をすべて確認できない', 'source-changed':'提供記録の根拠が変わった','classification-unclear':'勤務・休憩等の分類を確認できない',
};
export const visitDutyStatusLabels:Readonly<Record<z.infer<typeof visitDutyStatus>,string>>={
 pending:'独立確認待ち',confirmed:'確認済み',returned:'差し戻し',stale:'旧版・根拠変更（現行実働ではありません）',
};

/** Never infer unrecorded time as work or a break. Exact JST day-relative
 * input: empty or invalid dates remain unconfirmed. */
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u;
export function parseVisitDutyClock(value:string,end:boolean):number|null{
 if(end&&['24:00','24:00:00'].includes(value))return 86400;
 if(!clock.test(value))return null;
 const [h,m,s='0']=value.split(':');return Number(h)*3600+Number(m)*60+Number(s);
}
export function formatVisitDutyClock(value:number):string{
 const f=(v:number)=>String(v).padStart(2,'0');
 return `${f(Math.floor(value/3600))}:${f(Math.floor(value%3600/60))}:${f(value%60)}`;
}
// Native work_hours is stored in hundredths of an hour (36 seconds).
export function internalQuantityMatches(actualSeconds:number,declaredSeconds:number):boolean {
 return Math.round(actualSeconds/36)*36===declaredSeconds;
}
export function visitDutySourceCovered(source:Pick<VisitDutySource,'status'|'intervals'|'internal'>,decl:VisitDutyDeclaration){
 if(source.status!=='observed'||!decl.complete)return false;
 if(decl.kind==='no-work')return source.intervals.length===0&&!source.internal?.length;
 if(!contiguousDuty(decl.intervals)||decl.intervals[0].startSecond===0||decl.intervals.at(-1)!.endSecond===86400)return false;
 const within=(target:VisitDutySpan,cover:readonly VisitDutySpan[])=>{
  let cursor=target.startSecond;
  for(const row of cover){
   if(row.endSecond<=cursor||row.startSecond>=target.endSecond)continue;
   if(row.startSecond>cursor)return false;
   cursor=Math.max(cursor,row.endSecond);
   if(cursor>=target.endSecond)return true;
  }
  return false;
 };
 const work=decl.intervals.filter(r=>r.kind==='work');
 const service=decl.intervals.filter(r=>r.category==='service');
 const quantitiesMatch=source.internal?.every(span=>internalQuantityMatches(work.reduce((seconds,row)=>seconds+Math.max(0,
  Math.min(row.endSecond,span.endSecond)-Math.max(row.startSecond,span.startSecond)),0),span.declaredSeconds));
 return quantitiesMatch!==false&&source.intervals.every(visit=>within(visit,work))&&service.every(interval=>within(interval,source.intervals));
}
