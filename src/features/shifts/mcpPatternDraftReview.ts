import { rrulestr } from 'rrule';
import { buildFloatingDate } from '@/utils/googleSync';
import { buildPatternRuleString, computeOccurrenceDateTimes, jstDateStrFromOccurrence } from '@/utils/shiftRecurrence';
import { parseShiftPatternDraft, patternDraftRule, type ShiftPatternDraft } from '../../../supabase/functions/_shared/mcp-shift-pattern-candidates';

type Master = { id: string; name?: string };
type Catalog = { organizationId: string; clients: Master[]; staffs: Master[]; serviceTypes: Master[]; staffRoles: Master[] };

export function importPatternDraft(text: string, catalog: Catalog): ShiftPatternDraft {
    if (text.length > 50000) throw new Error('候補は1件ずつ貼り付けてください。');
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new Error('候補のJSONを確認してください。'); }
    const draft = parseShiftPatternDraft(value);
    if (!draft || draft.organization_id !== catalog.organizationId.toLowerCase()) {
        throw new Error('現在の事業所の有効な候補を指定してください。');
    }
    const contains = (masters: Master[], id: string) => masters.some(m => m.id.toLowerCase() === id);
    if (!contains(catalog.clients,draft.client_id) || draft.segments.some(segment =>
        (segment.service_type_id !== null && !contains(catalog.serviceTypes,segment.service_type_id))
        || segment.staffs.some(staff => !contains(catalog.staffs,staff.staff_id)
            || (staff.staff_role_id !== null && !contains(catalog.staffRoles,staff.staff_role_id))))) {
        throw new Error('利用者・担当者・サービス・役割のいずれかを現在の選択肢で確認できません。');
    }
    return draft;
}

/** The exact existing monthly recurrence and overnight helper; this is a pure
 * preview, never an assertion of saved or newly generated shifts. */
export function previewPatternDraft(draft: ShiftPatternDraft, month: string) {
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('対象月を確認してください。');
    const [year,m] = month.split('-').map(Number);
    const days = new Date(Date.UTC(year,m,0)).getUTCDate();
    const rule = rrulestr(buildPatternRuleString(year,m,draft.start_time,patternDraftRule(draft)));
    return rule.between(buildFloatingDate(year,m,1,0,0),buildFloatingDate(year,m,days,23,59),true).map(date => ({
        day:jstDateStrFromOccurrence(date),...computeOccurrenceDateTimes(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate(),draft.start_time,draft.end_time)
    }));
}

export type PatternReviewDays = { month:string; clientId:string; exceptions:{line:number;date:string;reason:string;start:string;end:string;segments:string[]}[]; unverifiedDays:string[] };
/** A paste is a review aid only; the existing authorized form and month
 * preview remain the source of truth. Never apply exception changes. */
export function importPatternReview(text:string,catalog:Catalog,targetMonth?:string) {
    if (text.length>50000) throw new Error('候補は1件ずつ貼り付けてください。');
    let parsed:unknown;try{parsed=JSON.parse(text)}catch{throw new Error('候補のJSONを確認してください。')}
    if (!parsed || typeof parsed!=='object'||!('draft' in parsed)) return {draft:importPatternDraft(text,catalog),days:null};
    const p=parsed as Record<string,unknown>;
    if(Object.keys(p).sort().join(',')!=='draft,exceptions,month,unverified_days'||typeof p.month!=='string'||!targetMonth||p.month!==targetMonth||!Array.isArray(p.exceptions)||p.exceptions.length>100||!Array.isArray(p.unverified_days)||p.unverified_days.length>31)throw new Error('対象月と例外情報を確認してください。');
    const draft=importPatternDraft(JSON.stringify(p.draft),catalog);
    const day=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&v.startsWith(p.month+'-')&&Number.isFinite(Date.parse(v))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
    const exceptions=p.exceptions.map((e:unknown)=>{
        if(!e||typeof e!=='object')throw new Error('例外情報を確認してください。');
        const x=e as Record<string,unknown>, schedule=x.observed_schedule;
        if(!day(x.date)||!Number.isSafeInteger(x.line)||Number(x.line)<1||Number(x.line)>10000||typeof x.reason!=='string'||x.reason.length>300||!schedule||typeof schedule!=='object')throw new Error('例外情報を確認してください。');
        const observed=importPatternDraft(JSON.stringify({...schedule,schema_version:1,organization_id:draft.organization_id,weekdays:draft.weekdays,auto_assign:false}),catalog);
        if(observed.client_id!==draft.client_id)throw new Error('例外と利用者が一致しません。');
        const name=(masters:Master[],id:string|null,fallback:string)=>id===null?'':masters.find(m=>m.id.toLowerCase()===id)?.name??fallback;
        const segments=observed.segments.map(seg=>seg.start_time+'〜'+seg.end_time+'／'+[name(catalog.serviceTypes,seg.service_type_id,'サービス名未取得'),...seg.staffs.map(st=>name(catalog.staffs,st.staff_id,'担当名未取得')+(st.staff_role_id?'（'+name(catalog.staffRoles,st.staff_role_id,'役割名未取得')+'）':''))].filter(Boolean).join('、'));
        return {line:Number(x.line),date:x.date,reason:x.reason,start:observed.start_time,end:observed.end_time,segments};
    });
    if(!p.unverified_days.every(day)||new Set(p.unverified_days).size!==p.unverified_days.length)throw new Error('未確認日を確認してください。');
    return {draft,days:{month:p.month,clientId:draft.client_id,exceptions,unverifiedDays:p.unverified_days as string[]}};
}
