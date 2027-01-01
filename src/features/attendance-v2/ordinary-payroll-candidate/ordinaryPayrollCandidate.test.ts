import { describe, expect, it, vi } from 'vitest';
import { requiredOrdinaryWindow, type OrdinaryCalculationFrame } from '../ordinary-calculation/calculateOrdinaryCandidate';
import {
  calculateOrdinaryPayrollCandidate, ordinaryPayrollMoneySchema, payrollCategories,
  type OrdinaryPayrollMoney,
} from './calculateOrdinaryPayrollCandidate';
import { formatCanonicalPayrollCsvPreview, exactPayrollCsvTime } from '../payroll-export/csvTemplatePreview';

vi.mock('server-only', () => ({}));

const caseId='a0000000-0000-4000-8000-000000000001';
const periodStart='2026-06-01',periodEndExclusive='2026-07-01';
const pin='a'.repeat(64);
const jstDate=(s:number)=>new Date((s+9*3600)*1000).toISOString().slice(0,10);
const amount=(yen:string,denominator='1')=>({numeratorYen:yen,denominator});

/** Anonymous synthetic source projection; no DB writes or external data. */
function frame(start=periodStart,until=periodEndExclusive): OrdinaryCalculationFrame {
  const {window}=requiredOrdinaryWindow(start,until,1,1)!;
  const days=Array.from({length:(window.endSecond-window.startSecond)/86400},(_,i)=>jstDate(window.startSecond+i*86400));
  return {caseId,framePin:pin,sealVersion:1,periodStart:start,periodEndExclusive:until,sealedWorkedSeconds:0,window,
    rule:{regime:'ordinary',ruleVersion:2,contextVersion:3,weekStartsOn:1,dailyLimitSeconds:28800,weeklyLimitSeconds:144000,
      nightWindow:{startSecond:79200,endSecond:18000},monthlyOvertimePeriod:{startDay:1},
      crossWeekAllocation:'unresolved',payrollBoundaryAllocation:'unresolved'},
    calendar:{scope:{employerId:'synthetic',workerId:'synthetic',calendarRevision:pin,ruleRevision:'2',scheduleRevision:pin},
      state:'approved',days:days.map(dateJst=>({dateJst,evidenceRef:'cal:'+dateJst,basis:'fixed_weekday',
        statutoryHoliday:false,scheduledHoliday:false,publicHoliday:false,officeHoliday:false,specialPremiumDay:false})),adjustments:[],
      scheduleApprovalPins:[],scheduleVersionPins:[]},
    actualDays:days.map(workDate=>({workDate,sourcePin:pin,
      sourceKind:'confirmed-nonwork',workedSeconds:0,explicitNonwork:true,duties:[]})),
    externalDays:days.map(workDate=>({workDate,sourcePin:pin,kind:'no-external-work'})),
  };
}
function put(f: OrdinaryCalculationFrame, workDate:string, startHour:number, seconds:number, holiday=false) {
  const d=f.actualDays.find(x=>x.workDate===workDate)!;
  const startSecond=Date.parse(workDate+'T00:00:00+09:00')/1000+startHour*3600;
  const endSecond=startSecond+seconds;
  d.sourceKind='manual';d.explicitNonwork=false;d.workedSeconds=seconds;
  d.duties=[{dutyId:'duty:'+workDate,dutyVersion:'1:1',span:{startSecond,endSecond},
    evidence:[{reference:'ev:'+workDate,kind:'confirmed-attendance',startSecond,endSecond}]}];
  if(workDate>=f.periodStart&&workDate<f.periodEndExclusive)f.sealedWorkedSeconds+=seconds;
  f.calendar.days.find(x=>x.dateJst===workDate)!.statutoryHoliday=holiday;
}
const money=():OrdinaryPayrollMoney=>({
  sourceKind:'internal',sourceFamily:'legacy-manual',hourlyYen:'1600',roundingMode:'none',
  statutory:payrollCategories.map((category,i)=>({category,requiredBps:[2500,5000,3500,2500][i],proposedBps:[2000,5000,3500,2500][i]})),
  allowances:[
    {label:'合成の手当一',amountYen:'100',stackingMode:'max-fixed',stackingGroup:pin,creditCategory:null},
    {label:'合成の手当二',amountYen:'200',stackingMode:'max-fixed',stackingGroup:pin,creditCategory:null},
    {label:'合成の手当三',amountYen:'300',stackingMode:'coexist',stackingGroup:null,creditCategory:'ordinary-overtime'},
  ],
  expenses:[{label:'合成の経費',amountYen:'150'}],
});
function workedFrame(){
  const f=frame();
  for(const i of [1,2,3,4,5])put(f,'2026-06-0'+i,8,10*3600);
  put(f,'2026-06-06',22,2*3600,true);
  return f;
}

const ceiling = { roundingMode: 'confirmed-final-yen-ceiling', roundingPin: 'b'.repeat(64) } as const;

describe('one verified terminal ceiling on internal monthly gross',()=>{
  it.each([
    [0,amount('0'),0], [1,amount('1','3600'),1], [3599,amount('3599','3600'),1],
    [3600,amount('1'),1], [3601,amount('3601','3600'),2],
  ] as const)('keeps %i seconds exact before the single whole-yen step',(seconds,raw,finalGrossYen)=>{
    const f=frame();
    if(seconds)put(f,periodStart,9,seconds);
    const m={...money(),hourlyYen:'1',allowances:[]};
    const unrounded=calculateOrdinaryPayrollCandidate(f,m);
    expect(unrounded).toMatchObject({status:'candidate',workedSeconds:seconds,proposedGross:raw,expenseTotal:amount('150')});
    expect(unrounded).not.toHaveProperty('finalGrossYen');
    expect(calculateOrdinaryPayrollCandidate(f,{...m,...ceiling})).toStrictEqual({...unrounded,finalGrossYen});
  });
  it('sums selected allowances and exact premiums once and keeps expenses separate',()=>{
    const m=money();m.statutory[0].proposedBps=2500;
    const f=workedFrame();
    const raw=calculateOrdinaryPayrollCandidate(f,m);
    const priced=calculateOrdinaryPayrollCandidate(f,{...m,...ceiling});
    expect(priced).toStrictEqual({...raw,finalGrossYen:89620});
    expect(priced).toMatchObject({base:amount('83200'),totalProposedStatutory:amount('5920'),
      selectedAllowanceTotal:amount('500'),expenseTotal:amount('150'),formalPayroll:false});
  });
  it('does not round each day, item, interval or premium, including reordered and split visit evidence',()=>{
    const f=frame();
    for(const date of [periodStart,'2026-06-02'])put(f,date,22,2);
    f.actualDays[0].sourceKind='visit-duty';
    const m={...money(),...ceiling,sourceFamily:'visit-included' as const,hourlyYen:'400'};
    const expected={workedSeconds:4,base:amount('4','9'),totalProposedStatutory:amount('1','9'),
      proposedGross:amount('4505','9'),finalGrossYen:501};
    expect(calculateOrdinaryPayrollCandidate(f,m)).toMatchObject(expected);
    const duty=f.actualDays[0].duties[0],{startSecond,endSecond}=duty.span;
    duty.evidence=[{reference:'second',kind:'confirmed-attendance',startSecond:startSecond+1,endSecond},
      {reference:'first',kind:'confirmed-attendance',startSecond,endSecond:startSecond+1}];
    expect(calculateOrdinaryPayrollCandidate(f,{...m,allowances:[...m.allowances].reverse()})).toMatchObject(expected);
  });
  it('preserves a single unit beyond floating-point precision until the ceiling is complete',()=>{
    const f=frame();put(f,periodStart,22,1);
    const m=money();m.statutory[3].proposedBps=4723;
    m.allowances=['A','B','C'].map(label=>({label,amountYen:'100000000',creditCategory:null,stackingMode:'coexist',stackingGroup:null}));
    // 31,787 * (10,000 + 4,723) = 13 yen and 1/36,000,000 yen.
    expect(calculateOrdinaryPayrollCandidate(f,{...m,...ceiling,hourlyYen:'31787'})).toMatchObject({
      proposedGross:amount('10800000468000001','36000000'),finalGrossYen:300000014,
    });
  });
  it('a sub-yen shortfall still holds even if the rounded total could cover it',()=>{
    const f=frame();put(f,periodStart,22,1);
    const m=money();m.statutory[3].proposedBps=0;
    const r=calculateOrdinaryPayrollCandidate(f,{...m,...ceiling,hourlyYen:'1',allowances:[]});
    expect(r).toMatchObject({status:'candidate',reviewState:'shortfall-held',totalShortfall:amount('1','14400'),
      proposedGross:amount('1','3600')});
    expect(r).not.toHaveProperty('finalGrossYen');
  });
  it('does not price external sources, documented-only policies or missing time evidence with the new rule',()=>{
    const f=frame(),m=money();
    for(const r of [
      calculateOrdinaryPayrollCandidate(f,{...m,...ceiling,sourceKind:'external-confirmed'}),
      calculateOrdinaryPayrollCandidate(f,{...m,roundingMode:'documented-final-held'}),
    ])expect(r).toStrictEqual({periodStart,periodEndExclusive,status:'held',reason:'rounding'});
    f.actualDays.pop();
    expect(calculateOrdinaryPayrollCandidate(f,{...m,...ceiling})).toStrictEqual({periodStart,periodEndExclusive,status:'held',reason:'actual'});
  });
  it('requires an exact lowercase policy pin only with the confirmed mode and never accepts an input total',()=>{
    const m=money();
    const invalid=[
      {...m,roundingMode:ceiling.roundingMode},
      ...[undefined,null,'B'.repeat(64),'b'.repeat(63),'b'.repeat(65),'b'.repeat(63)+'\n','g'.repeat(64)]
        .map(roundingPin=>({...m,...ceiling,roundingPin})),
      {...m,roundingPin:undefined}, {...m,roundingPin:ceiling.roundingPin},
      {...m,roundingMode:'documented-final-held',roundingPin:ceiling.roundingPin},
      {...m,...ceiling,finalGrossYen:1}, {...m,...ceiling,roundingMode:'ceiling'},
    ];
    for(const input of invalid)expect(ordinaryPayrollMoneySchema.safeParse(input).success).toBe(false);
  });
});

describe('exact ordinary payroll from the existing proved time calculator',()=>{
  it('separates statutory scope, contractual premiums, chosen allowances, credit, insufficiency and expenses',()=>{
    const r=calculateOrdinaryPayrollCandidate(workedFrame(),money());
    expect(r).toMatchObject({status:'candidate',sourceKind:'internal',reviewState:'shortfall-held',formalPayroll:false,
      base:amount('83200'),proposedGross:amount('88820'),expenseTotal:amount('150'),
      workedSeconds:52*3600,overtimeNightSeconds:0,holidayNightSeconds:2*3600,
      totalStatutoryRequired:amount('5920'),totalShortfall:amount('500'),
      totalProposedStatutory:amount('5120'),selectedAllowanceTotal:amount('500')});
    if(r.status==='held')throw Error('expected monetary candidate');
    expect(r.statutory).toEqual([
      {category:'ordinary-overtime',seconds:10*3600,requiredBps:2500,proposedBps:2000,required:amount('4000'),proposed:amount('3200'),creditApplied:amount('300'),shortfall:amount('500')},
      {category:'over60',seconds:0,requiredBps:5000,proposedBps:5000,required:amount('0'),proposed:amount('0'),creditApplied:amount('0'),shortfall:amount('0')},
      {category:'holiday',seconds:2*3600,requiredBps:3500,proposedBps:3500,required:amount('1120'),proposed:amount('1120'),creditApplied:amount('0'),shortfall:amount('0')},
      {category:'night',seconds:2*3600,requiredBps:2500,proposedBps:2500,required:amount('800'),proposed:amount('800'),creditApplied:amount('0'),shortfall:amount('0')},
    ]);
    expect(r.discretionary.map(v=>[v.amount,v.selected,v.creditApplied,v.stackingMode,v.comparisonGroup,v.creditCategory]))
      .toEqual([[amount('100'),false,amount('0'),'max-fixed',1,null],[amount('200'),true,amount('0'),'max-fixed',1,null],
        [amount('300'),true,amount('300'),'coexist',null,'ordinary-overtime']]);
  });
  it('uses the higher monthly overtime amount instead of counting an hour in both buckets',()=>{
    const f=frame();
    for(const d of f.actualDays)if(d.workDate>=periodStart&&d.workDate<periodEndExclusive)put(f,d.workDate,6,12*3600);
    const m=money();
    m.statutory[0].proposedBps=2500;
    const r=calculateOrdinaryPayrollCandidate(f,m);
    if(r.status==='held')throw Error('expected monetary candidate');
    expect(r.statutory[0].required).toEqual(amount('24000')); // Exactly first 60h.
    expect(r.statutory[0].seconds).toBe(60*3600);
    expect(r.statutory[1].seconds).toBeGreaterThan(0);
    expect(BigInt(r.statutory[1].required.numeratorYen)).toBeGreaterThan(BigInt(0));
    expect(r.totalShortfall).toEqual(amount('0'));
  });
  it('does not round a second and does not count separate evidence parts twice',()=>{
    const f=frame(),m=money();
    m.allowances=[];m.expenses=[];m.hourlyYen='1601';
    put(f,periodStart,22,2);
    const a=calculateOrdinaryPayrollCandidate(f,m);
    const duty=f.actualDays[0].duties[0],{startSecond,endSecond}=duty.span;
    duty.evidence=[{reference:'late',kind:'confirmed-attendance',startSecond:startSecond+1,endSecond},
      {reference:'early',kind:'confirmed-attendance',startSecond,endSecond:startSecond+1}];
    const b=calculateOrdinaryPayrollCandidate(f,m);
    expect(a).toEqual(b);
    expect(a).toMatchObject({workedSeconds:2,base:amount('1601','1800'),totalStatutoryRequired:amount('1601','7200'),
      proposedGross:amount('1601','1440')});
    if(a.status==='held') throw Error('expected exact candidate');
    expect(a.statutory[3]).toMatchObject({seconds:2,requiredBps:2500,proposedBps:2500});
  });
  it('does not present an external result or formal output when external source was selected',()=>{
    const m=money();
    m.sourceKind='external-confirmed';m.statutory[0].proposedBps=2500;
    const r=calculateOrdinaryPayrollCandidate(workedFrame(),m);
    expect(r).toMatchObject({status:'internal-comparison',sourceKind:'external-confirmed',reviewState:'internal-comparison-only',formalPayroll:false});
    expect(r).not.toHaveProperty('externalAmount');
    expect(r).not.toHaveProperty('resultId');
  });
  it('reduces a fractional base and night premium at full precision before checking whole yen',()=>{
    const m={...money(),allowances:[],expenses:[],hourlyYen:'1440'};
    const f=frame();
    put(f,periodStart,22,2);
    expect(calculateOrdinaryPayrollCandidate(f,m)).toMatchObject({
      status:'candidate',base:amount('4','5'),totalProposedStatutory:amount('1','5'),proposedGross:amount('1'),
    });
  });
  it('does not invent data or recover from unconfirmed rules, unsupported rounding or competing credit',()=>{
    const f=workedFrame(),m=money();
    expect(calculateOrdinaryPayrollCandidate(f,{...m,roundingMode:'documented-final-held'})).toMatchObject({status:'held',reason:'rounding'});
    const competing=money();
    competing.allowances[1].creditCategory='ordinary-overtime';
    expect(calculateOrdinaryPayrollCandidate(f,competing)).toMatchObject({status:'held',reason:'credit'});
    const tied=money();
    tied.allowances[1].amountYen='100';
    expect(calculateOrdinaryPayrollCandidate(f,tied)).toMatchObject({status:'held',reason:'overlap'});
    const bad=money();bad.statutory[0].requiredBps=0;
    expect(calculateOrdinaryPayrollCandidate(f,bad)).toMatchObject({status:'held',reason:'basis'});
    const unknown=structuredClone(f);unknown.externalDays[0].kind='intervals';
    expect(calculateOrdinaryPayrollCandidate(unknown,m)).toMatchObject({status:'held',reason:'actual'});
    expect(ordinaryPayrollMoneySchema.safeParse({...m,externalAmount:'1000'}).success).toBe(false);
    expect(ordinaryPayrollMoneySchema.safeParse({...m,hourlyYen:'01'}).success).toBe(false);
  });
  it('only prices a visit-inclusive approved month with its own admitted family; legacy attestation cannot substitute',()=>{
    const f=workedFrame(),m=money();
    f.actualDays[0].sourceKind='visit-duty';
    f.actualDays.find(d=>d.workDate==='2026-06-07')!.sourceKind='visit-duty-nonwork';
    expect(calculateOrdinaryPayrollCandidate(f,m)).toMatchObject({status:'held',reason:'versions'});
    const actual=calculateOrdinaryPayrollCandidate(f,{...m,sourceFamily:'visit-included'});
    const manual=calculateOrdinaryPayrollCandidate(workedFrame(),m);
    expect(actual).toEqual({...manual,sourceFamily:'visit-included'});
    expect(calculateOrdinaryPayrollCandidate(workedFrame(),{...m,sourceFamily:'visit-included'})).toMatchObject({status:'held',reason:'versions'});
    expect(calculateOrdinaryPayrollCandidate(f,{...m,sourceFamily:'visit-included',sourceKind:'external-confirmed'}))
      .toMatchObject({status:'internal-comparison',sourceFamily:'visit-included',formalPayroll:false});
  });
  it('preserves explicit zero without silently turning missing amount into zero',()=>{
    const m=money();m.allowances[2].amountYen='0';
    const r=calculateOrdinaryPayrollCandidate(workedFrame(),m);
    expect(r).toMatchObject({status:'candidate',totalShortfall:amount('800')});
    const missing={...m,allowances:[{...m.allowances[2],amountYen:null}]};
    expect(ordinaryPayrollMoneySchema.safeParse(missing).success).toBe(false);
  });
});

describe('#301 independent time and amount precision at the month boundary',()=>{
  it('retains two half-minutes through approval and rounds only the sum in yen',()=>{
    const split=frame();
    put(split,'2026-06-01',8,30);
    put(split,'2026-06-02',9,30);
    const same=frame();
    put(same,'2026-06-01',8,60);
    const policy={...money(),...ceiling,allowances:[],expenses:[]};
    const view=calculateOrdinaryPayrollCandidate(split,policy);
    expect(view).toEqual(calculateOrdinaryPayrollCandidate(same,policy));
    expect(view).toMatchObject({status:'candidate',workedSeconds:60,proposedGross:amount('80','3'),finalGrossYen:27});
    if(view.status!=='candidate')throw Error('missing calculation');
    const output=(unit:string,decimalPlaces:number)=>formatCanonicalPayrollCsvPreview({
      schemaVersion:1,templateId:'test-301',revision:'v1',format:'csv',encoding:'utf-8',
      columns:[{source:'record_id',heading:'合成ID'},{source:'worked_time',heading:'実働',unit,decimalPlaces},
        {source:'gross_yen',heading:'原額確認後の検証額'}],
    },{id:'synthetic',workedSeconds:view.workedSeconds,grossYen:view.finalGrossYen});
    expect(output('hours',9)).toMatchObject({status:'held',reason:'inexact_time'});
    expect(output('minutes',0)).toMatchObject({status:'preview_only',cells:['synthetic','1','27']});
    expect(output('seconds',0)).toMatchObject({status:'preview_only',cells:['synthetic','60','27']});
    expect(calculateOrdinaryPayrollCandidate(split,policy)).toEqual(view);
    expect(split.actualDays.slice(0,2).map(d=>d.workedSeconds)).toEqual([30,30]);
  });
  it('rejects unrepresentable or invalid export values without changing the calculation',()=>{
    for(const n of [-1,1.5,NaN,Number.MAX_SAFE_INTEGER+1])expect(exactPayrollCsvTime(n,'minutes',2)).toBeNull();
    for(const n of [-1,10,1.5,NaN])expect(exactPayrollCsvTime(60,'seconds',n)).toBeNull();
    expect(exactPayrollCsvTime(30,'minutes',1)).toBe('0.5');
    expect(exactPayrollCsvTime(30,'minutes',0)).toBeNull();
  });
});
