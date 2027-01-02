import { describe, expect, it } from 'vitest';
import { draftShiftPatterns, type ShiftPatternSourceRow } from '../../../supabase/functions/_shared/mcp-shift-pattern-candidates';
import { importPatternDraft, previewPatternDraft, importPatternReview } from './mcpPatternDraftReview';

const org='00000000-0000-4000-8000-000000000001',client='00000000-0000-4000-8000-000000000002',staff='00000000-0000-4000-8000-000000000003';
const schedule={client_id:client,start_time:'22:00',end_time:'06:00',segments:[{start_time:'23:00',end_time:'02:00',service_type_id:null,staffs:[{staff_id:staff,staff_role_id:null}]}]};
const month='2027-01';
const row=(line:number,date:string,plan:ShiftPatternSourceRow['schedule']=schedule)=>({line,date,schedule:plan});
const catalog={organizationId:org,clients:[{id:client}],staffs:[{id:staff}],serviceTypes:[],staffRoles:[]};
describe('MCP shift pattern candidates',()=>{
 it('extracts only observed weekly schedule, distinguishes exceptions, gaps and original preview',()=>{
  const got=draftShiftPatterns({organization_id:org,month,rows:[row(1,'2027-01-03'),row(2,'2027-01-10'),row(3,'2027-01-17',{...schedule,start_time:'21:00'}),row(4,'2027-01-24')]});
  expect(got.status).toBe('candidate_only');
  expect(got.candidates).toHaveLength(1);
  const candidate=got.candidates[0];
  expect(candidate.exceptions[0]).toMatchObject({line:3,changed_fields:['start_time']});
  expect(candidate.unverified_days).toEqual(['2027-01-31']);
  expect(candidate.draft.auto_assign).toBe(false);
  const form=importPatternDraft(JSON.stringify(candidate.draft),catalog);
  const preview=previewPatternDraft(form,month);
  expect(preview.map(x=>x.day)).toEqual(candidate.occurrence_days);
  expect(preview.at(-1)).toMatchObject({day:'2027-01-31',startAt:'2027-01-31T13:00:00.000Z',endAt:'2027-01-31T21:00:00.000Z',isOvernight:true});
 });
 it('does not infer a biweekly anchor, tied candidates, duplicate source dates or unknown rows',()=>{
  for(const rows of [[row(1,'2027-01-03'),row(2,'2027-01-17')],[row(1,'2027-01-03'),row(2,'2027-01-10',{...schedule,start_time:'21:00'})],[row(1,'2027-01-03'),row(2,'2027-01-03')],[row(1,'2027-01-03',null)]]){
   const got=draftShiftPatterns({organization_id:org,month,rows});
   expect(got.candidates).toHaveLength(0);expect(got.unresolved).toHaveLength(rows.length);
  }
 });
 it('rejects date spill and duplicate line; rejects unknown foreign catalog or auto-add',()=>{
  expect(()=>draftShiftPatterns({organization_id:org,month,rows:[row(1,'2027-02-01')]})).toThrow();
  expect(()=>draftShiftPatterns({organization_id:org,month,rows:[row(1,'2027-01-03'),row(1,'2027-01-10')]})).toThrow();
  const draft=draftShiftPatterns({organization_id:org,month,rows:[row(1,'2027-01-03'),row(2,'2027-01-10')]}).candidates[0].draft;
  expect(()=>importPatternDraft(JSON.stringify({...draft,auto_assign:true}),catalog)).toThrow();
  expect(()=>importPatternDraft(JSON.stringify(draft),{...catalog,staffs:[]})).toThrow();
  expect(()=>importPatternDraft(JSON.stringify(draft),{...catalog,organizationId:staff})).toThrow();
 });
});

it('accepts explicit month-start biweekly and nth-weekday rules only with supplied evidence and matches the canonical preview',()=>{
 for(const [recurrence,expected] of [
   [{frequency:'WEEKLY',interval:2,anchor:'month_start'},['2027-01-03','2027-01-17','2027-01-31']],
   [{frequency:'MONTHLY',weeks:[1,3]},['2027-01-03','2027-01-17']],
 ] as const){
  const got=draftShiftPatterns({organization_id:org,month,rows:[row(1,'2027-01-03'),row(2,'2027-01-17'),row(3,'2027-01-10')],
    explicit_patterns:[{baseline_line:1,member_lines:[1,2,3],weekdays:['SU'],recurrence:recurrence.frequency==='MONTHLY'?{...recurrence,weeks:[...recurrence.weeks]}:{...recurrence}}]});
  const candidate=got.candidates[0];
  expect(candidate.occurrence_days).toEqual(expected);
  expect(candidate.exceptions[0]).toMatchObject({line:3,changed_fields:['recurrence']});
  expect(previewPatternDraft(importPatternDraft(JSON.stringify(candidate.draft),catalog),month).map(x=>x.day)).toEqual(expected);
 }
});

it('retains exception evidence and unverified dates in the selected monthly review envelope',()=>{
 const c=draftShiftPatterns({organization_id:org,month,rows:[row(1,'2027-01-03'),row(2,'2027-01-10'),row(3,'2027-01-17',{...schedule,start_time:'21:00'})]}).candidates[0];
 const payload={draft:c.draft,month,exceptions:c.exceptions.map(e=>({line:e.line,date:e.date,reason:e.reason,observed_schedule:e.observed_schedule})),unverified_days:c.unverified_days};
 const result=importPatternReview(JSON.stringify(payload),catalog,month);
 expect(result.days).toMatchObject({month,clientId:client,exceptions:[{line:3,date:'2027-01-17',start:'21:00',end:'06:00'}],unverifiedDays:['2027-01-24','2027-01-31']});
 expect(()=>importPatternReview(JSON.stringify(payload),catalog,'2027-02')).toThrow();
 expect(()=>importPatternReview(JSON.stringify({...payload,unverified_days:['2027-01-32']}),catalog,month)).toThrow();
});
