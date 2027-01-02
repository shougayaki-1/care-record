import { z } from 'npm:zod@^4.3.6';

const section = z.enum(['schedule', 'records', 'attendance', 'statements']);
export const myOverviewReadSelector = z.strictObject({
  organization_id: z.uuid(),
  start: z.iso.date(),
  end: z.iso.date(),
  section,
});
const isoTime = z.iso.datetime({ offset: true });
const count = z.int().nonnegative();
const eventState = z.enum(['pending','confirmed','remanded','cancelled']);
const stateRow = z.strictObject({
  day: z.iso.date(), status: z.enum(['ready','held','excluded']),
  workedSeconds: count.nullable(), plannedSeconds: count.nullable(), paidLeaveSeconds: count.nullable(),
  pendingCount: count.nullable(), leaveStatuses: z.array(eventState).max(1000).nullable(),
  revisedEventStatuses: z.array(eventState).max(1000).nullable(),
});
const rowSchemas = {
  schedule: z.strictObject({ id: z.guid(), start_at: isoTime, end_at: isoTime, status: z.enum(['draft','published','cancelled']).nullable() }),
  records: z.strictObject({ id: z.guid(), start_at: isoTime, status: z.enum(['pending','approved','remanded']) }),
  attendance: stateRow,
  statements: z.strictObject({ id: z.guid(), period_start: z.iso.date(), period_end: z.iso.date(), revision: count.positive(), released_at: isoTime }),
};
type Input = z.output<typeof myOverviewReadSelector>;

function safeOrigin(value?:string){try{const u=new URL(value??'');return u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash?u.origin:null;}catch{return null;}}
export async function readMyOverviewSection(input: Input, rpc: (args: {p_org:string;p_start:string;p_end:string;p_section:string}) => PromiseLike<{data:unknown;error:unknown}>,appOrigin?:string) {
  const origin=safeOrigin(appOrigin);
  const safeDay=z.iso.date().safeParse(input.start);
  const startHint=safeDay.success?safeDay.data:null;
  const paths={schedule:startHint?'/app/shifts/my?month='+startHint.slice(0,7):'/app/shifts/my',records:'/app/history',
    attendance:startHint?'/app/attendance-v2/me/work?day='+startHint:'/app/attendance-v2/me/work',
    statements:startHint?'/app/attendance-v2/me/statements?month='+startHint.slice(0,7):'/app/attendance-v2/me/statements'};
  const web_url=origin&&Object.hasOwn(paths,input.section)?origin+paths[input.section]:null;
  const permit_url=origin&&(input.section==='attendance'||input.section==='statements')?origin+'/app/attendance-v2/me/connector':null;
  const unavailable = {state:'unavailable',section:input.section,web_url,permit_url,
    message:'取得できません。未登録・0・処理済みとは断定できません。対象事業所、期間、現在の権限や照会許可を確認し、正規Web画面を利用してください。'} as const;
  try {
    const { organization_id, start, end, section } = myOverviewReadSelector.parse(input);
    const days = (Date.parse(end)-Date.parse(start))/86_400_000;
    if (!Number.isInteger(days) || days<1 || days>31) return unavailable;
    const {data,error}=await rpc({p_org:organization_id,p_start:start,p_end:end,p_section:section});
    if (error) return unavailable;
    const parsed=z.strictObject({section:z.literal(section),start:z.literal(start),end:z.literal(end),
      hasMore:z.boolean(), rows:z.array(rowSchemas[section]).max(100),
      ...(section==='attendance'?{staff_id:z.guid()}:{}),
    }).safeParse(data);
    if (!parsed.success) return unavailable;
    const rows=parsed.data.rows;
    // No missing day is interpreted as a normal zero. The DB returns each
    // day once, including not-applicable days. Never synthesize a total.
    if(section==='attendance'){
      if(parsed.data.hasMore||rows.length!==days||!rows.every((r,i)=>
        'day' in r && Date.parse(r.day)===Date.parse(start)+i*86_400_000 &&
        (r.status==='ready'||r.workedSeconds===null&&r.paidLeaveSeconds===null)&&
        (r.status!=='excluded'||r.plannedSeconds===null&&r.pendingCount===null&&r.leaveStatuses===null&&r.revisedEventStatuses===null))) return unavailable;
    }else if(new Set(rows.map(r=>'id' in r?r.id:null)).size!==rows.length)return unavailable;
    const message=section==='attendance'?'確認済み実働・予定・有給休暇を区別してください。pendingCount は勤怠申請のみの承認待ち件数で、提供・内勤原本の承認待ちを含みません。保留・対象外は未計算で0ではありません。staff_id は現在本人の入力候補にだけ使用し、過去日の本人関係や申請権限はWebで再確認します。差戻しの対象IDを確認できない場合は正規Webから訂正してください。':
      section==='statements'?'本人公開済み明細の日付・版です。給与額・支給・旧明細は未取得です。':
      section==='records'?'本人の実勤務職員として取得できた提供記録です。未提出・内勤原本の全件とは異なります。':
      '本人に割り当てられた予定です。勤務実績や承認を意味しません。';
    return {state:'available',...parsed.data,web_url,permit_url:null,message} as const;
  }catch{return unavailable;}
}
