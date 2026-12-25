import { describe, expect, it } from 'vitest';
import { calculateOrdinaryCandidate, ordinaryCalculationFrameSchema, requiredOrdinaryWindow,
  type OrdinaryCalculationFrame } from './calculateOrdinaryCandidate';

const hash='a'.repeat(64);
const day=86400;
const hour=3600;
const jstDate=(s:number)=>new Date((s+9*3600)*1000).toISOString().slice(0,10);
const midnight=(s:string)=>Date.parse(s+'T00:00:00+09:00')/1000;

// Pure source-shape fixture only: does not create a grant, approved shift,
// payroll entry, calendar, or sealed result in any environment.
function fixture(monthlyStartDay=1):OrdinaryCalculationFrame {
  const periodStart='2026-06-01',periodEndExclusive='2026-07-01';
  const {window}=requiredOrdinaryWindow(periodStart,periodEndExclusive,1,monthlyStartDay)!;
  const days=Array.from({length:(window.endSecond-window.startSecond)/day},(_,i)=>jstDate(window.startSecond+i*day));
  return {
    caseId:'a0000000-0000-4000-8000-000000000001',framePin:hash,sealVersion:1,
    periodStart,periodEndExclusive,sealedWorkedSeconds:0,window,
    rule:{regime:'ordinary',ruleVersion:2,contextVersion:3,weekStartsOn:1,dailyLimitSeconds:28800,weeklyLimitSeconds:144000,
      nightWindow:{startSecond:79200,endSecond:18000},monthlyOvertimePeriod:{startDay:monthlyStartDay},
      crossWeekAllocation:'unresolved',payrollBoundaryAllocation:'unresolved'},
    calendar:{scope:{employerId:'employer',workerId:'worker',calendarRevision:hash,ruleRevision:'2',scheduleRevision:hash},
      state:'approved',days:days.map(dateJst=>({dateJst,evidenceRef:'cal:'+dateJst,basis:'fixed_weekday',
        statutoryHoliday:false,scheduledHoliday:false,publicHoliday:false,officeHoliday:false,specialPremiumDay:false})),adjustments:[]},
    actualDays:days.map(workDate=>({workDate,sourcePin:hash,
      sourceKind:'confirmed-nonwork',workedSeconds:0,explicitNonwork:true,duties:[]})),
    externalDays:days.map(workDate=>({workDate,sourcePin:hash,kind:'no-external-work'})),
  };
}
function work(f:OrdinaryCalculationFrame,workDate:string,startHour:number,duration:number) {
  const d=f.actualDays.find(x=>x.workDate===workDate)!;
  const startSecond=midnight(workDate)+startHour*hour,endSecond=startSecond+duration*hour;
  d.sourceKind='manual';d.explicitNonwork=false;d.workedSeconds=duration*hour;
  d.duties=[{dutyId:'duty:'+workDate,dutyVersion:'1:1',span:{startSecond,endSecond},
    evidence:[{reference:'ev:'+workDate,kind:'confirmed-attendance',startSecond,endSecond}]}];
  if(workDate>=f.periodStart&&workDate<f.periodEndExclusive)f.sealedWorkedSeconds+=duration*hour;
}
describe('ordinary candidate from complete approved sources',()=>{
  it('uses whole accrual months and whole crossing weeks, not a calendar-month shortcut',()=>{
    const f=fixture(10);
    expect(f.window.startSecond).toBe(midnight('2026-05-04'));
    expect(f.window.endSecond).toBe(midnight('2026-07-13'));
    expect(ordinaryCalculationFrameSchema.safeParse(f).success).toBe(true);
    expect(calculateOrdinaryCandidate(f).status).toBe('candidate');
  });
  it('daily and additional weekly never sum duplicated ordinary overtime, H and N separate',()=>{
    const f=fixture();work(f,'2026-06-01',8,10);work(f,'2026-06-02',8,10);
    work(f,'2026-06-03',8,10);work(f,'2026-06-04',8,10);work(f,'2026-06-05',8,10);
    work(f,'2026-06-06',22,2);
    f.calendar.days.find(d=>d.dateJst==='2026-06-06')!.statutoryHoliday=true;
    const r=calculateOrdinaryCandidate(f);expect(r.status).toBe('candidate');
    if(r.status!=='candidate')throw new Error('candidate required');
    expect(r.daily.seconds).toBe(10*hour);
    expect(r.additionalWeekly.seconds).toBe(0);
    expect(r.ordinaryOvertime.seconds).toBe(10*hour);
    expect(r.statutoryHoliday.seconds).toBe(2*hour);
    expect(r.night.seconds).toBe(2*hour);
    expect(r.holidayNight.seconds).toBe(2*hour);
    expect(r.monthlyOver60.seconds).toBe(0);
    expect(r.formalPayroll).toBe(false);
  });
  it('60-hour excess is a subset of ordinary overtime, excludes holiday and preserves exact threshold second',()=>{
    const f=fixture();
    for(const d of f.actualDays)if(d.workDate>=f.periodStart&&d.workDate<f.periodEndExclusive)work(f,d.workDate,0,12);
    f.calendar.days.find(d=>d.dateJst==='2026-06-30')!.statutoryHoliday=true;
    const r=calculateOrdinaryCandidate(f);
    if(r.status!=='candidate')throw new Error('candidate required');
    expect(r.statutoryHoliday.seconds).toBe(12*hour);
    expect(r.monthlyOver60.seconds).toBe(r.ordinaryOvertime.seconds-60*hour);
    expect(r.ordinaryOvertime.seconds).toBe(r.daily.seconds+r.additionalWeekly.seconds);
    expect(r.monthlyOver60.intervals[0].startSecond).toBeGreaterThan(r.ordinaryOvertime.intervals[0].startSecond);
  });
  it('a verified visit duty uses the same exact interval calculation as manual and explicit visit nonwork stays distinct',()=>{
    const f=fixture(); work(f,'2026-06-01',8,10);
    const prior=calculateOrdinaryCandidate(f);
    f.actualDays.find(d=>d.workDate==='2026-06-01')!.sourceKind='visit-duty';
    f.actualDays.find(d=>d.workDate==='2026-06-02')!.sourceKind='visit-duty-nonwork';
    expect(ordinaryCalculationFrameSchema.safeParse(f).success).toBe(true);
    expect(calculateOrdinaryCandidate(f)).toEqual(prior);
    f.actualDays.find(d=>d.workDate==='2026-06-01')!.sourceKind='visit-duty-nonwork';
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'actual'});
    f.actualDays.find(d=>d.workDate==='2026-06-01')!.sourceKind='visit-duty';
    f.actualDays.find(d=>d.workDate==='2026-06-02')!.sourceKind='visit-duty';
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'actual'});
  });
  it('missing confirmed nonwork and external authority are not zero',()=>{
    const f=fixture();f.actualDays.pop();expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'coverage'});
    const g=fixture();g.externalDays[0].kind='intervals';expect(calculateOrdinaryCandidate(g)).toMatchObject({status:'held',reason:'external'});
  });
  it('does not infer a changed seal or unsupported cross-day duty',()=>{
    const f=fixture();work(f,'2026-06-01',8,10);f.sealedWorkedSeconds++;
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'versions'});
    const g=fixture();work(g,'2026-06-01',22,4);
    expect(calculateOrdinaryCandidate(g)).toMatchObject({status:'held',reason:'boundary'});
  });
  it('reuses the same exact-microsecond holiday kernel for an approved prospective transfer',()=>{
    const f=fixture(), original='2026-06-01', replacement='2026-06-02';
    work(f,original,8,10);work(f,replacement,8,10);
    f.calendar.days.find(x=>x.dateJst===original)!.statutoryHoliday=true;
    f.calendar.adjustments=[{verification:'trusted_adapter_verified',scope:f.calendar.scope,evidenceRef:'actual-transfer',
      kind:'predesignated_substitute',originalDateJst:original,replacementDateJst:replacement,
      originalDayRef:'cal:'+original,replacementDayRef:'cal:'+replacement,
      decidedAtEpochMicroseconds:String(BigInt(midnight(original))*BigInt(1_000_000)-BigInt(1))}];
    expect(ordinaryCalculationFrameSchema.safeParse(f).success).toBe(true);
    const r=calculateOrdinaryCandidate(f);
    if(r.status!=='candidate')throw new Error('candidate required');
    expect(r.statutoryHoliday.seconds).toBe(10*hour);
    expect(r.statutoryHoliday.intervals[0].startSecond).toBe(midnight(replacement)+8*hour);
    expect(r.daily.seconds).toBe(2*hour);
    f.calendar.adjustments[0].decidedAtEpochMicroseconds=String(BigInt(midnight(original))*BigInt(1_000_000));
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'calendar'});
  });
  it('does not infer approval-time roster provenance from the current schedule pin',()=>{
    const f=fixture();f.calendar.days[0].basis='shift_designation';
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'schedule'});
  });
  it('uses only exact approving roster pins for shift-designated calendar entries',()=>{
    const f=fixture(),d=f.calendar.days[0].dateJst;
    f.calendar.days[0].basis='shift_designation';
    f.calendar.scheduleApprovalPins=[{day:d,version:23}];
    f.calendar.scheduleVersionPins=[{day:d,version:23}];
    expect(ordinaryCalculationFrameSchema.safeParse(f).success).toBe(true);
    expect(calculateOrdinaryCandidate(f).status).toBe('candidate');
    f.calendar.scheduleVersionPins[0].version=24;
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'schedule'});
    f.calendar.scheduleVersionPins=[{day:d,version:23},{day:d,version:23}];
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'schedule'});
    f.calendar.scheduleVersionPins=[{day:f.calendar.days[1].dateJst,version:23}];
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'schedule'});
  });
  it('only the approved ordinary thresholds, explicit night band and pin are accepted',()=>{
    const f=fixture();
    expect(ordinaryCalculationFrameSchema.safeParse({...f,rule:{...f.rule,regime:'variable'}}).success).toBe(false);
    expect(ordinaryCalculationFrameSchema.safeParse({...f,calendar:{...f.calendar,scope:{...f.calendar.scope,scheduleRevision:''}}}).success).toBe(false);
  });
});
