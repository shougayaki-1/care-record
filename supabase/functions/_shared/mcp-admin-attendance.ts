import { z } from 'npm:zod@^4.3.6';

const day=z.iso.date().refine(d=>d>='1001-01-01'&&d<='9999-01-01');
const section=z.enum(['actuals','closing','recalculation']);
const reason=z.enum(['source_conflict','claim_conflict','interrupted_break','pending','continuation','external',
 'leave_conflict','nonwork_conflict','unconfirmed','planned','correction_changed','employer_conflict','rules','range',
 'prior_week','prior_month','week_boundary','future','outside','other']).nullable();
const count=z.int().nonnegative();
const actuals=z.array(z.strictObject({
 day,status:z.enum(['ready','held','excluded']),reason,workedSeconds:count.nullable(),plannedSeconds:count.nullable(),
 paidLeaveSeconds:count.nullable(),pendingCount:count.nullable(),
})).max(62);
const closing=z.strictObject({
 status:z.enum(['ready','held']),reason,checkDate:day.nullable(),workedSeconds:count.nullable(),officeOnly:z.boolean(),
 history:z.array(z.strictObject({id:z.guid(),version:count.positive(),at:z.iso.datetime({offset:true}),current:z.boolean(),workedSeconds:count.nullable()})).max(50),
 hasMoreHistory:z.boolean(),
});
const recalculation=z.strictObject({
 state:z.enum(['unrequested','queued','retry','failed','current','held','excluded']),
 checkedAt:z.iso.datetime({offset:true}).nullable(),reason,workedSeconds:count.nullable(),
});
const schemas={actuals,closing,recalculation};
export const adminAttendanceSelector=z.strictObject({organization_id:z.uuid(),staff_id:z.uuid(),start:day,end:day,section});
type Input=z.output<typeof adminAttendanceSelector>;
function safeOrigin(value?:string){try{const u=new URL(value??'');return u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash?u.origin:null;}catch{return null;}}

export async function readAdminAttendance(input:Input,rpc:(args:{p_org:string;p_staff:string;p_start:string;p_end:string;p_section:string})=>PromiseLike<{data:unknown;error:unknown}>,appOrigin?:string){
 const origin=safeOrigin(appOrigin);
 const unavailable={state:'unavailable',section:input.section,web_url:origin?origin+'/app/attendance-v2/me/connector':null,
   message:'現在の事業所、職員・対象期間、事業所オーナー権限、管理者用照会許可を確認してください。取得できない値を0や正常状態とは断定しません。'};
 try{
   const v=adminAttendanceSelector.parse(input);
   const days=(Date.parse(v.end)-Date.parse(v.start))/86_400_000;
   if(!Number.isInteger(days)||days<1||days>62||v.start>='9999-01-01'||v.section==='recalculation'&&days!==1)return unavailable;
   const r=await rpc({p_org:v.organization_id,p_staff:v.staff_id,p_start:v.start,p_end:v.end,p_section:v.section});
   if(r.error)return unavailable;
   const parsed=z.strictObject({section:z.literal(v.section),staff:z.guid(),start:z.literal(v.start),end:z.literal(v.end),data:schemas[v.section]}).safeParse(r.data);
   if(!parsed.success||parsed.data.staff.toLowerCase()!==v.staff_id.toLowerCase())return unavailable;
   const data=parsed.data.data;
   if(v.section==='actuals'){
     if(!Array.isArray(data)||data.length!==days||!data.every((r,i)=>Date.parse(r.day)===Date.parse(v.start)+i*86_400_000
       &&(r.status==='ready'||r.workedSeconds===null&&r.paidLeaveSeconds===null)
       &&(r.status!=='excluded'||r.plannedSeconds===null&&r.pendingCount===null)))return unavailable;
   }else if('history' in data){
     if(data.status!=='ready'&&data.workedSeconds!==null||data.history.filter(h=>h.current).length>1
       ||new Set(data.history.map(h=>h.id)).size!==data.history.length)return unavailable;
   }else if('state' in data&&data.state!=='current'&&data.workedSeconds!==null)return unavailable;
   const guidance=v.section==='actuals'?'pendingCountは勤務補完・休暇など勤怠申請だけの承認待ち件数です。提供・内勤の原本承認待ちは含みません。保留日は0時間ではありません。必要な日を正規Webで確認してください。':
      v.section==='closing'&&'history' in data?data.status==='ready'&&data.history.some(h=>h.current)?'現在有効な締め履歴があります。追加の締めは不要です。':data.status==='ready'?'締め可能ですが、まだ現在有効な締め履歴はありません。正規Webで対象期間・現在の状態を確認して締めてください。':'保留中です。対象日・理由を正規Webで確認して解消してください。':
      v.section==='recalculation'&&'state' in data&&(data.state==='queued'||data.state==='retry')?'再計算は待機・処理中です。再送せず同じ対象日の状態を確認してください。':'現在の再計算状態を正規Webで確認してください。';
   const query=v.section==='recalculation'
     ? new URLSearchParams({staff:v.staff_id,day:v.start,kind:'time'})
     : new URLSearchParams({staff:v.staff_id,start:v.start,end:v.end,workMode:v.section,...(v.section==='actuals'?{day:v.start}:{})});
   const path=v.section==='recalculation'?'/app/attendance-v2/recalculation?':'/app/attendance-v2/work?';
   return {state:'available',...parsed.data,web_url:origin?origin+path+query:null,
     message:guidance+' 原本の詳細・訂正・承認・期間締めの正式操作はWebで行います。給与金額は未取得です。結果不明時は盲目的に再送しないでください。',
   };
 }catch{return unavailable;}
}
