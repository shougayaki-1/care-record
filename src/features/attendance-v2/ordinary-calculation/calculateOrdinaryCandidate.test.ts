import { describe, expect, it } from 'vitest';
import { calculateOrdinaryCandidate, ordinaryCalculationFrameSchema, requiredOrdinaryWindow,
  type OrdinaryCalculationFrame } from './calculateOrdinaryCandidate';
import { calculateOrdinaryPayrollCandidate } from '../ordinary-payroll-candidate/calculateOrdinaryPayrollCandidate';

const hash='a'.repeat(64);
const day=86400;
const hour=3600;
const jstDate=(s:number)=>new Date((s+9*3600)*1000).toISOString().slice(0,10);
const midnight=(s:string)=>Date.parse(s+'T00:00:00+09:00')/1000;

// Pure source-shape fixture only: does not create a grant, approved shift,
// payroll entry, calendar, or sealed result in any environment.
function fixture(monthlyStartDay=1, periodStart='2026-06-01', periodEndExclusive='2026-07-01',
  weekStartsOn:0|1=1):OrdinaryCalculationFrame {
  const {window}=requiredOrdinaryWindow(periodStart,periodEndExclusive,weekStartsOn,monthlyStartDay)!;
  const days=Array.from({length:(window.endSecond-window.startSecond)/day},(_,i)=>jstDate(window.startSecond+i*day));
  return {
    caseId:'a0000000-0000-4000-8000-000000000001',framePin:hash,sealVersion:1,
    periodStart,periodEndExclusive,sealedWorkedSeconds:0,window,
    rule:{regime:'ordinary',ruleVersion:2,contextVersion:3,weekStartsOn,dailyLimitSeconds:28800,weeklyLimitSeconds:144000,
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
function work(f:OrdinaryCalculationFrame,workDate:string,startHour:number,duration:number,breakStartHour?:number) {
  const d=f.actualDays.find(x=>x.workDate===workDate)!;
  const startSecond=midnight(workDate)+startHour*hour,endSecond=startSecond+duration*hour;
  d.sourceKind='manual';d.explicitNonwork=false;d.workedSeconds=duration*hour;
  d.duties=[{dutyId:'duty:'+workDate,dutyVersion:'1:1',span:{startSecond,endSecond},
    evidence:[{reference:'ev:'+workDate,kind:'confirmed-attendance',startSecond,endSecond}]}];
  if(breakStartHour!==undefined){
    const startSecond=midnight(workDate)+breakStartHour*hour;
    d.duties[0].evidence.push({reference:'break:'+workDate,kind:'confirmed-break',startSecond,endSecond:startSecond+hour});
    d.workedSeconds-=hour;
  }
  if(workDate>=f.periodStart&&workDate<f.periodEndExclusive)f.sealedWorkedSeconds+=d.workedSeconds;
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
  it.each([
    {regime:'variable'}, {regime:'flex'}, {regime:'unknown'}, {regime:null}, {regime:undefined},
    {dailyLimitSeconds:0}, {weeklyLimitSeconds:36000}, {monthlyOvertimePeriod:undefined},
    {nightWindow:{startSecond:79201,endSecond:18000}}, {ruleVersion:0},
  ])('holds an unsupported or incomplete rule even at the arithmetic entry point (%j)',change=>{
    const f=fixture();
    // Reflect the runtime value from a non-reader caller without widening the contract.
    Object.assign(f.rule,change);
    expect(calculateOrdinaryCandidate(f)).toMatchObject({status:'held',reason:'rule'});
  });
  it('only the approved ordinary thresholds, explicit night band and pin are accepted',()=>{
    const f=fixture();
    expect(ordinaryCalculationFrameSchema.safeParse({...f,rule:{...f.rule,regime:'variable'}}).success).toBe(false);
    expect(ordinaryCalculationFrameSchema.safeParse({...f,calendar:{...f.calendar,scope:{...f.calendar.scope,scheduleRevision:''}}}).success).toBe(false);
  });
});

// #281 §5. The 35-day window is synthetic. It tests the hand-off from
// approved-source arithmetic to the money candidate, never a real approval.
describe('December 2026 ordinary time and payroll candidates', () => {
  function december() {
    const f = fixture(1, '2026-12-01', '2027-01-01', 0);
    for (const item of f.calendar.days) {
      item.statutoryHoliday = new Date(item.dateJst + 'T00:00:00Z').getUTCDay() === 0;
    }
    return f;
  }
  const span = (date: string, from: number, until: number) => ({
    startSecond: midnight(date) + from * hour, endSecond: midnight(date) + until * hour,
  });
  function price(frame: OrdinaryCalculationFrame, grossYen: number, sourceFamily: 'legacy-manual' | 'visit-included' = 'legacy-manual') {
    const parsed = ordinaryCalculationFrameSchema.parse(frame);
    expect(parsed.actualDays).toHaveLength(35);
    const time = calculateOrdinaryCandidate(parsed);
    expect(time).toMatchObject({ status: 'candidate', formalPayroll: false });
    const pay = calculateOrdinaryPayrollCandidate(parsed, {
      sourceKind: 'internal', sourceFamily, hourlyYen: '1600', roundingMode: 'none',
      statutory: [
        { category: 'ordinary-overtime', requiredBps: 2500, proposedBps: 2500 },
        { category: 'over60', requiredBps: 5000, proposedBps: 5000 },
        { category: 'holiday', requiredBps: 3500, proposedBps: 3500 },
        { category: 'night', requiredBps: 2500, proposedBps: 2500 },
      ],
      allowances: [], expenses: [],
    });
    expect(pay).toMatchObject({
      status: 'candidate', formalPayroll: false, reviewState: 'no-shortfall-in-supported-scope',
      proposedGross: { numeratorYen: String(grossYen), denominator: '1' },
    });
    return { time, pay };
  }

  it.each(['T02', 'T03', 'T04'])('%s prices one daily excess even when the day contains two visits', id => {
    const f = december();
    const date = '2026-12-14';
    const end = id === 'T02' ? 19 : 20;
    work(f, date, 9, end - 9, id === 'T02' ? undefined : 14);
    const day = f.actualDays.find(d => d.workDate === date)!;
    if (id === 'T03') {
      day.sourceKind = 'visit-duty';
      day.duties[0].evidence = [
        { reference: 'first', kind: 'confirmed-attendance', ...span(date, 9, 14) },
        { reference: 'rest', kind: 'confirmed-break', ...span(date, 14, 15) },
        { reference: 'last', kind: 'confirmed-attendance', ...span(date, 15, 20) },
      ];
    }
    const { time, pay } = price(f, 16800, id === 'T03' ? 'visit-included' : 'legacy-manual');
    const daily = { seconds: 7200, intervals: [span(date, end - 2, end)] };
    expect(time).toMatchObject({
      worked: { seconds: 36000, intervals: id === 'T02' ? [span(date, 9, 19)] : [span(date, 9, 14), span(date, 15, 20)] },
      daily, additionalWeekly: { seconds: 0, intervals: [] }, ordinaryOvertime: daily,
    });
    if (pay.status !== 'candidate') throw new Error('expected internal candidate');
    expect(pay.statutory[0]).toMatchObject({ category: 'ordinary-overtime', seconds: 7200 });
    if (id === 'T03') {
      // Even a complete seal cannot silently turn the unknown hour into a break.
      day.duties[0].evidence.splice(1, 1);
      expect(calculateOrdinaryCandidate(f)).toMatchObject({ status: 'held', reason: 'actual' });
    }
  });

  it.each([
    { id: 'T15', hours: [10, 8, 8, 8, 8, 2], dailyDate: '2026-12-14', weeklyStart: 9 },
    { id: 'T16', hours: [8, 8, 8, 8, 2, 10], dailyDate: '2026-12-19', weeklyStart: 16 },
  ])('$id attributes daily and additional weekly excess to their own intervals', c => {
    const f = december();
    c.hours.forEach((hours, i) => {
      const date = '2026-12-' + (14 + i);
      if (hours === 2) work(f, date, 9, hours);
      else work(f, date, 9, hours + 1, 12);
    });
    const { time } = price(f, 72000);
    expect(time).toMatchObject({
      worked: { seconds: 158400 },
      daily: { seconds: 7200, intervals: [span(c.dailyDate, 18, 20)] },
      additionalWeekly: { seconds: 7200, intervals: [span('2026-12-19', c.weeklyStart, c.weeklyStart + 2)] },
      ordinaryOvertime: { seconds: 14400 },
    });
  });

  it.each([
    { id: 'T08', date: '2026-12-14', start: 9, end: 18, rest: 12, worked: 8, daily: 0, holiday: 0, night: 0, gross: 12800 },
    { id: 'T29', date: '2026-12-14', start: 13, end: 24, rest: 17, worked: 10, daily: 2, holiday: 0, night: 2, gross: 17600 },
    { id: 'T30', date: '2026-12-13', start: 9, end: 19, rest: 12, worked: 9, daily: 0, holiday: 9, night: 0, gross: 19440 },
    { id: 'T31', date: '2026-12-13', start: 20, end: 24, rest: undefined, worked: 4, daily: 0, holiday: 4, night: 2, gross: 9440 },
  ])('$id keeps night overlap and never charges daily excess on statutory holidays', c => {
    const f = december();
    work(f, c.date, c.start, c.end - c.start, c.rest);
    const { time } = price(f, c.gross);
    const night = { seconds: c.night * hour, intervals: c.night ? [span(c.date, 22, 24)] : [] };
    expect(time).toMatchObject({
      worked: { seconds: c.worked * hour },
      daily: { seconds: c.daily * hour }, ordinaryOvertime: { seconds: c.daily * hour },
      statutoryHoliday: { seconds: c.holiday * hour }, night,
      overtimeNight: c.daily ? night : { seconds: 0 }, holidayNight: c.holiday ? night : { seconds: 0 },
    });
  });

  it.each([
    { id: 'T32', statutory: true, gross: 81280 },
    { id: 'T33', statutory: false, gross: 80000 },
  ])('$id counts only the non-statutory day toward the additional week', c => {
    const f = december();
    for (const day of [14, 15, 16, 17, 18]) work(f, '2026-12-' + day, 9, 9, 12);
    if (c.statutory) work(f, '2026-12-13', 9, 9, 12);
    else {
      f.calendar.days.find(d => d.dateJst === '2026-12-19')!.scheduledHoliday = true;
      work(f, '2026-12-19', 9, 8);
    }
    const { time } = price(f, c.gross);
    expect(time).toMatchObject({
      worked: { seconds: 48 * hour }, daily: { seconds: 0 },
      statutoryHoliday: { seconds: c.statutory ? 8 * hour : 0 },
      additionalWeekly: { seconds: c.statutory ? 0 : 8 * hour,
        intervals: c.statutory ? [] : [span('2026-12-19', 9, 17)] },
    });
  });

  it.each([
    { id: 'T54', prior: 60, holiday: 0, from: 17, gross: 265600 },
    { id: 'R07', prior: 59.5, holiday: 8, from: 17.5, gross: 281680 },
  ])('$id splits the 60-hour threshold inside the final daily interval, excluding holidays', c => {
    const f = december();
    // Five days in each preceding week. After daily excess each week has exactly 40h.
    for (const d of ['01', '02', '03', '04', '05', '07', '08', '09', '10', '11']) {
      work(f, '2026-12-' + d, 7, d === '11' ? 14 - (60 - c.prior) : 14);
    }
    if (c.holiday) work(f, '2026-12-06', 9, 9, 12);
    work(f, '2026-12-14', 9, 10);
    const { time, pay } = price(f, c.gross);
    const excess = (19 - c.from) * hour;
    expect(time).toMatchObject({
      daily: { seconds: (c.prior + 2) * hour }, additionalWeekly: { seconds: 0 },
      statutoryHoliday: { seconds: c.holiday * hour },
      monthlyOver60: { seconds: excess, intervals: [span('2026-12-14', c.from, 19)] },
    });
    if (pay.status !== 'candidate') throw new Error('expected internal candidate');
    expect(pay.statutory.map(line => [line.category, line.seconds, line.requiredBps])).toEqual([
      ['ordinary-overtime', 60 * hour, 2500], ['over60', excess, 5000],
      ['holiday', c.holiday * hour, 3500], ['night', 0, 2500],
    ]);
  });
});
