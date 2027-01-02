// #861: candidates only, based on explicitly supplied structured rows. No
// document parsing, DB access, inferred permissions, or formal expansion here.
const weekdays = ['SU','MO','TU','WE','TH','FR','SA'] as const;
type Weekday = typeof weekdays[number];
type Staff = { staff_id: string; staff_role_id: string | null };
type Segment = { start_time: string; end_time: string; service_type_id: string | null; staffs: Staff[] };
type Schedule = { client_id: string; start_time: string; end_time: string; segments: Segment[] };
export type PatternRecurrence =
  | { frequency:'WEEKLY'; interval:1|2|3|4; anchor:'month_start' }
  | { frequency:'MONTHLY'; weeks:number[] };
export type ShiftPatternDraft = Schedule & { schema_version: 1; organization_id: string; weekdays: Weekday[]; auto_assign: false; recurrence?:PatternRecurrence };
type ExplicitPattern={baseline_line:number;member_lines:number[];weekdays:Weekday[];recurrence:PatternRecurrence};
export type ShiftPatternSourceRow = { line: number; date: string; schedule: Schedule | null };
type Inputs = { organization_id: string; month: string; rows: ShiftPatternSourceRow[]; explicit_patterns?:ExplicitPattern[] };
const guid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const validMonth = (v: unknown): v is string => typeof v === 'string' && /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(v);
const validTime = (v: unknown): v is string => typeof v === 'string' && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(v);
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).length === allowed.length && allowed.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const nullableGuid = (v: unknown): v is string | null => v === null || guid(v);
const lower = (v: string | null) => v === null ? null : v.toLowerCase();
const mins = (time: string) => Number(time.slice(0,2))*60+Number(time.slice(3,5));
function parseSchedule(v: unknown): Schedule | null {
  if (!record(v)||!keys(v,['client_id','start_time','end_time','segments'])||!guid(v.client_id)||!validTime(v.start_time)||!validTime(v.end_time)||!Array.isArray(v.segments)||v.segments.length<1||v.segments.length>32) return null;
  const start = mins(v.start_time), end = mins(v.end_time);
  const limit = end <= start ? end+1440 : end;
  const result: Segment[] = [];
  for (const s of v.segments) {
    if (!record(s)||!keys(s,['start_time','end_time','service_type_id','staffs'])||!validTime(s.start_time)||!validTime(s.end_time)||!nullableGuid(s.service_type_id)||!Array.isArray(s.staffs)||s.staffs.length<1||s.staffs.length>20) return null;
    // Same parent/segment overnight convention as the existing recurrence.
    const beginRaw=mins(s.start_time), finishRaw=mins(s.end_time);
    const begin=beginRaw+(end<=start&&beginRaw<start?1440:0);
    const finish=begin-beginRaw+finishRaw+(finishRaw<=beginRaw?1440:0);
    if (begin<start||finish>limit||finish<=begin) return null;
    const staffs: Staff[]=[];
    for (const x of s.staffs) {
      if(!record(x)||!keys(x,['staff_id','staff_role_id'])||!guid(x.staff_id)||!nullableGuid(x.staff_role_id)) return null;
      staffs.push({staff_id:x.staff_id.toLowerCase(),staff_role_id:lower(x.staff_role_id)});
    }
    if(new Set(staffs.map(x=>x.staff_id)).size!==staffs.length) return null;
    staffs.sort((a,b)=>a.staff_id.localeCompare(b.staff_id));
    result.push({start_time:s.start_time,end_time:s.end_time,service_type_id:lower(s.service_type_id),staffs});
  }
  return {client_id:v.client_id.toLowerCase(),start_time:v.start_time,end_time:v.end_time,segments:result};
}

function parseRecurrence(v:unknown):PatternRecurrence|null {
 if(!record(v))return null;
 if(keys(v,['frequency','interval','anchor'])&&v.frequency==='WEEKLY'&&[1,2,3,4].includes(v.interval as number)&&v.anchor==='month_start')return {frequency:'WEEKLY',interval:v.interval as 1|2|3|4,anchor:'month_start'};
 if(keys(v,['frequency','weeks'])&&v.frequency==='MONTHLY'&&Array.isArray(v.weeks)&&v.weeks.length>=1&&v.weeks.length<=5&&v.weeks.every(x=>Number.isInteger(x)&&x>=1&&x<=5)&&new Set(v.weeks).size===v.weeks.length)return {frequency:'MONTHLY',weeks:[...v.weeks].sort((a,b)=>a-b)};
 return null;
}
export function patternDraftRule(draft:Pick<ShiftPatternDraft,'weekdays'|'recurrence'>):string {
 const rule=draft.recurrence;
 return rule?.frequency==='MONTHLY'?'FREQ=MONTHLY;BYDAY='+rule.weeks.flatMap(w=>draft.weekdays.map(d=>String(w)+d)).join(',')
  :'FREQ=WEEKLY;INTERVAL='+(rule?.interval??1)+';BYDAY='+draft.weekdays.join(',');
}
/** The existing Web modal accepts only this exact narrow recurring candidate.
 * Organization, current allowed catalog and proper save authorization must
 * still be validated in that Web session, not by this pure parser. */
export function parseShiftPatternDraft(input: unknown): ShiftPatternDraft | null {
  if (!record(input)||!keys(input,['schema_version','organization_id','client_id','start_time','end_time','segments','weekdays','auto_assign',...(Object.prototype.hasOwnProperty.call(input,'recurrence')?['recurrence']:[])])||input.schema_version!==1||!guid(input.organization_id)||input.auto_assign!==false||!Array.isArray(input.weekdays)||input.weekdays.length<1||input.weekdays.length>7||!input.weekdays.every((x):x is Weekday=>weekdays.includes(x as Weekday))||new Set(input.weekdays).size!==input.weekdays.length) return null;
  const schedule=parseSchedule({client_id:input.client_id,start_time:input.start_time,end_time:input.end_time,segments:input.segments});
  const recurrence=Object.prototype.hasOwnProperty.call(input,'recurrence')?parseRecurrence(input.recurrence):undefined;
  if(recurrence===null)return null;
  return schedule ? {schema_version:1,organization_id:input.organization_id.toLowerCase(),...schedule,weekdays:input.weekdays,auto_assign:false,...(recurrence?{recurrence}:{})} : null;
}

function calendarDays(month: string): string[] {
  const [year,m]=month.split('-').map(Number);
  return Array.from({length:new Date(Date.UTC(year,m,0)).getUTCDate()},(_,i)=>month+'-'+String(i+1).padStart(2,'0'));
}
const dow=(day: string) => weekdays[new Date(day+'T00:00:00Z').getUTCDay()];
const millis=(day: string) => Date.parse(day+'T00:00:00Z');
// Only the closed existing modal modes. Weekly recurrence uses the existing
// RRULE default week-start Monday and DTSTART on the target month's first day.
export function patternOccurrenceDays(month:string,draft:Pick<ShiftPatternDraft,'weekdays'|'recurrence'>){
 const dates=calendarDays(month),first=dates[0],offset=(new Date(first+'T00:00:00Z').getUTCDay()+6)%7;
 return dates.filter(d=>{
  if(!draft.weekdays.includes(dow(d)))return false;
  const n=Number(d.slice(8)),rule=draft.recurrence;
  return rule?.frequency==='MONTHLY'?rule.weeks.includes(Math.ceil(n/7))
   :Math.floor((offset+n-1)/7)%(rule?.interval??1)===0;
 });
}

export function draftShiftPatterns(input: Inputs) {
  if(!input||!guid(input.organization_id)||!validMonth(input.month)||!Array.isArray(input.rows)||input.rows.length<1||input.rows.length>100) throw new Error('勤務表の対象月・事業所・行数を確認してください。');
  const calendar=calendarDays(input.month), daySet=new Set(calendar);
  const unresolved: {line:number;date:string;reason:string}[]=[];
  const groups=new Map<string,{line:number;date:string;schedule:Schedule}[]>();
  const numbers=new Set<number>();
  const byLine=new Map<number,{line:number;date:string;schedule:Schedule}>();
  for(const row of input.rows){
    if(!row||!Number.isSafeInteger(row.line)||row.line<1||row.line>10000||numbers.has(row.line)||!daySet.has(row.date)) throw new Error('資料の行番号と対象月内の日付を確認してください。');
    numbers.add(row.line);
    const schedule=parseSchedule(row.schedule);
    if(!schedule){unresolved.push({line:row.line,date:row.date,reason:'利用者・区間・担当・役割・時刻に未確定または表現できない項目があります。'});continue}
    byLine.set(row.line,{line:row.line,date:row.date,schedule});
    const key=schedule.client_id+'|'+dow(row.date);
    const list=groups.get(key)??[];
    list.push({line:row.line,date:row.date,schedule});groups.set(key,list);
  }
  const candidates: {draft:ShiftPatternDraft;observations:{line:number;date:string}[];exceptions:{line:number;date:string;reason:string;observed_schedule:Schedule;changed_fields:string[]}[];occurrence_days:string[];unverified_days:string[];rrule:string}[]=[];
  const explicitLines=new Set<number>();
  if(input.explicit_patterns!==undefined){
    if(!Array.isArray(input.explicit_patterns)||input.explicit_patterns.length>20)throw new Error('明示された規則の件数を確認してください。');
    for(const p of input.explicit_patterns){
      const base=byLine.get(p?.baseline_line),rule=parseRecurrence(p?.recurrence);
      if(!base||!rule||!Array.isArray(p.member_lines)||!p.member_lines.length||p.member_lines.length>100||!p.member_lines.includes(p.baseline_line)
        ||new Set(p.member_lines).size!==p.member_lines.length||!Array.isArray(p.weekdays)||p.weekdays.length<1||p.weekdays.length>7||!p.weekdays.every(x=>weekdays.includes(x))||new Set(p.weekdays).size!==p.weekdays.length)throw new Error('根拠のある定型行・明示規則を確認してください。');
      const members=p.member_lines.map(line=>byLine.get(line));
      if(members.some(r=>!r||r.schedule.client_id!==base.schedule.client_id||explicitLines.has(r.line)))throw new Error('規則の対象行・利用者を確認してください。');
      const rows=members as NonNullable<typeof members[number]>[];
      if(new Set(rows.map(x=>x.date)).size!==rows.length)throw new Error('同日の複数行を一つの定型にできません。');
      const draft:ShiftPatternDraft={schema_version:1,organization_id:input.organization_id.toLowerCase(),...base.schedule,weekdays:p.weekdays,recurrence:rule,auto_assign:false};
      const dates=patternOccurrenceDays(input.month,draft);
      if(!dates.includes(base.date))throw new Error('基準行の日付が明示された規則と一致しません。');
      const observations=rows.filter(x=>dates.includes(x.date)&&JSON.stringify(x.schedule)===JSON.stringify(base.schedule));
      const observed=new Set(observations.map(x=>x.line));
      for(const r of rows)explicitLines.add(r.line);
      candidates.push({draft,observations:observations.map(({line,date})=>({line,date})),
        exceptions:rows.filter(x=>!observed.has(x.line)).map(({line,date,schedule})=>({line,date,reason:'明示された規則または定型の区間と異なります。別予定として確認してください。',observed_schedule:schedule,
          changed_fields:[...(!dates.includes(date)?['recurrence']:[]),...(['start_time','end_time','segments'] as const).filter(k=>JSON.stringify(schedule[k])!==JSON.stringify(base.schedule[k]))]})),
        occurrence_days:dates,unverified_days:dates.filter(d=>!rows.some(x=>x.date===d)),rrule:patternDraftRule(draft)});
    }
  }
  for(const group of groups.values()){
    const list=group.filter(r=>!explicitLines.has(r.line));if(!list.length)continue;
    const signatures=new Map<string,typeof list>();
    for(const row of list){const k=JSON.stringify(row.schedule);const s=signatures.get(k)??[];s.push(row);signatures.set(k,s)}
    const ranked=[...signatures.values()].sort((a,b)=>new Set(b.map(x=>x.date)).size-new Set(a.map(x=>x.date)).size);
    const baseline=ranked[0], observed=[...new Set(baseline.map(x=>x.date))].sort();
    // A repeated day is not an independent observation. Do not infer a month
    // anchor or biweekly cadence from sparse/non-adjacent rows.
    const adjacent=observed.some((d,i)=>i>0&&millis(d)-millis(observed[i-1])===7*86400000);
    const clearWinner=ranked.length===1||observed.length>new Set(ranked[1].map(x=>x.date)).size;
    const noDuplicateDates=new Set(list.map(x=>x.date)).size===list.length;
    if(observed.length<2||!adjacent||!clearWinner||!noDuplicateDates){
      for(const row of list)unresolved.push({line:row.line,date:row.date,reason:'定型・例外、隔週起点、または同日複数区間の対応を確定できません。'});
      continue;
    }
    const weekday=dow(baseline[0].date), days=calendar.filter(d=>dow(d)===weekday), baselineLines=new Set(baseline.map(x=>x.line));
    candidates.push({
      draft:{schema_version:1,organization_id:input.organization_id.toLowerCase(),...baseline[0].schedule,weekdays:[weekday],auto_assign:false},
      observations:baseline.map(({line,date})=>({line,date})),
      exceptions:list.filter(x=>!baselineLines.has(x.line)).map(({line,date,schedule})=>({line,date,reason:'定型候補と異なるため既存個別シフトとして本人確認が必要。',observed_schedule:schedule,changed_fields:(['start_time','end_time','segments'] as const).filter(k=>JSON.stringify(schedule[k])!==JSON.stringify(baseline[0].schedule[k]))})),
      occurrence_days:days,
      unverified_days:days.filter(d=>!list.some(x=>x.date===d)),
      rrule:'FREQ=WEEKLY;INTERVAL=1;BYDAY='+weekday,
    });
  }
  return {status:'candidate_only' as const,month:input.month,candidates,unresolved,
    notice:['資料の確認済み行からの候補です。出現日は既存Webで表現できる暦日試算で、登録済み予定、新規作成件数、勤務実績、同期結果ではありません。',
      '月初起点の隔週・月次規則は明示された場合のみ、開始終了日と未観測日は推測しません。例外は個別予定として確認してください。',
      '正式Webで事業所を切り替え、既存のひな形との比較、対象月の出現プレビュー、保存と月次展開を本人が個別に行ってください。基本担当者は自動追加しません。']};
}
