import { createHash } from 'node:crypto';
import { reconcileOrdinaryPage, runOrdinaryRecalculation } from '@/lib/attendance/recalculation/ordinaryRecalculation';
import { calculateOrdinaryCandidate } from '../ordinary-calculation/calculateOrdinaryCandidate';
import { describe, expect, it, vi } from 'vitest';
import { requiredOrdinaryWindow, type OrdinaryCalculationFrame } from '../ordinary-calculation/calculateOrdinaryCandidate';
import {
  calculateOrdinaryPayrollCandidate, ordinaryPayrollMoneySchema, payrollCategories,
  type OrdinaryPayrollMoney,
} from './calculateOrdinaryPayrollCandidate';
import { ordinaryPayrollCandidateReader } from './ordinaryPayrollCandidateReader';
import { externalPayrollVerificationHandler } from './externalPayrollVerificationWeb';
import { readVerificationInbox } from './payrollVerificationInbox';
import { payrollVerificationHandler } from './payrollVerificationWeb';
import { formatCanonicalPayrollCsvPreview, exactPayrollCsvTime } from '../payroll-export/csvTemplatePreview';
import { verificationCsv, type VerificationCard } from './payrollVerification';

vi.mock('server-only', () => ({}));

const caseId='a0000000-0000-4000-8000-000000000001';
const organizationId='a0000000-0000-4000-8000-000000000002';
const workspace={organizationId,actorId:'a0000000-0000-4000-8000-000000000003',sessionId:'a0000000-0000-4000-8000-000000000004'};
const periodStart='2026-06-01',periodEndExclusive='2026-07-01';
const expiresAt='9999-01-01T00:00:00Z';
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
function ready(f=workedFrame(),m=money()){
  return {status:'ready',expiresAt,frame:f,money:m,valuePin:pin};
}
function ports(){
  return {permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>workspace),
    list:vi.fn(async()=>({status:'ready',previousCaseId:null as string|null,nextCaseId:null as string|null,
      cases:[{caseId,periodStart,periodEndExclusive,expiresAt,workerLabel:'合成職員'}]})),
    read:vi.fn(async():Promise<unknown>=>ready())};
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

describe('salary candidate reader observation boundaries',()=>{
  it('rechecks the exact rule version and never exposes its pin',async()=>{
    const f=frame();put(f,periodStart,9,1);
    const current=ready(f,{...money(),...ceiling,allowances:[]});
    const p=ports(),reader=ordinaryPayrollCandidateReader(p);
    p.read.mockResolvedValue(current);
    const view=await reader.read(caseId);
    expect(view).toMatchObject({status:'candidate',proposedGross:amount('4','9'),finalGrossYen:1});
    expect(JSON.stringify(view)).not.toContain(ceiling.roundingPin);
    expect(view).not.toHaveProperty('roundingPin');
    for(const next of [{...current.money,roundingPin:'f'.repeat(64)},money()]){
      p.read.mockResolvedValueOnce(current).mockResolvedValueOnce({...current,money:next});
      expect(await reader.read(caseId)).toBeNull();
    }
  });
  it('when disabled touches neither workspace nor native read/list',async()=>{
    const p=ports();p.permitted.mockReturnValue(false);
    const r=ordinaryPayrollCandidateReader(p);
    expect(await r.read(caseId)).toBeNull();expect(await r.list()).toBeNull();
    expect(p.readWorkspace).not.toHaveBeenCalled();expect(p.read).not.toHaveBeenCalled();expect(p.list).not.toHaveBeenCalled();
  });
  it('checks the exact native current result twice and returns only the view',async()=>{
    const p=ports(),r=ordinaryPayrollCandidateReader(p);
    expect(await r.read(caseId)).toMatchObject({status:'candidate',formalPayroll:false,proposedGross:amount('88820')});
    expect(p.read.mock.calls).toEqual([[organizationId,caseId],[organizationId,caseId]]);
    const current=await r.read(caseId);
    expect(current).not.toHaveProperty('valuePin');expect(current).not.toHaveProperty('frame');expect(current).not.toHaveProperty('expiresAt');
    const output=JSON.stringify(current);
    expect(output).not.toContain(pin);expect(output).not.toContain(caseId);
    expect(output).not.toContain('duty:');expect(output).not.toContain('stackingGroup');
    expect(current).toMatchObject({workedSeconds:52*3600,holidayNightSeconds:2*3600});
  });
  it('only mints the internal shared-surface receipt after the final exact session check',async()=>{
    const p=ports(),r=ordinaryPayrollCandidateReader(p);
    const got=await r.readReceipt(caseId);
    expect(got).toMatchObject({view:{status:'candidate',formalPayroll:false},deadline:Date.parse(expiresAt)});
    expect(got?.workspace).toMatch(/^[0-9a-f]{64}$/u);
    expect(got?.view).not.toHaveProperty('workspace');
    expect(got?.view).not.toHaveProperty('deadline');
    expect(p.read.mock.calls).toEqual([[organizationId,caseId],[organizationId,caseId]]);
    const q=ports();
    q.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace).mockResolvedValueOnce({...workspace,sessionId:caseId});
    expect(await ordinaryPayrollCandidateReader(q).readReceipt(caseId)).toBeNull();
  });
  it('drops any stale monetary pin, amount input, authoritative denial or actor change at final read',async()=>{
    for(const second of [{...ready(),valuePin:'b'.repeat(64)},ready(workedFrame(),{...money(),hourlyYen:'1601'}),ready(workedFrame(),{...money(),sourceFamily:'visit-included'}),{status:'denied'}]){
      const p=ports();p.read.mockResolvedValueOnce(ready()).mockResolvedValueOnce(second);
      expect(await ordinaryPayrollCandidateReader(p).read(caseId)).toBeNull();
    }
    const p=ports();p.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
      .mockResolvedValueOnce({...workspace,sessionId:caseId});
    expect(await ordinaryPayrollCandidateReader(p).read(caseId)).toBeNull();
  });
  it('never discloses malformed native inputs, cross-case amounts, or expired responses',async()=>{
    for(const invalid of [{...ready(),expiresAt:'2000-01-01T00:00:00Z'},ready({...workedFrame(),caseId:organizationId}),
      {...ready(),bindingId:organizationId},ready(workedFrame(),{...money(),hourlyYen:'NaN'})]){
      const p=ports();p.read.mockResolvedValue(invalid);
      expect(await ordinaryPayrollCandidateReader(p).read(caseId)).toBeNull();
    }
  });
  it('held on an authorized case is a reason only without arithmetic or underlying IDs',async()=>{
    const p=ports();p.read.mockResolvedValue({status:'held',reason:'value',caseId,periodStart,periodEndExclusive,expiresAt,valuePin:pin});
    expect(await ordinaryPayrollCandidateReader(p).read(caseId)).toEqual({status:'held',reason:'value',periodStart,periodEndExclusive});
  });
  it('returns minimal current cards and rejects an extra confidential field or drift',async()=>{
    const p=ports(),r=ordinaryPayrollCandidateReader(p);
    const got=await r.list();
    expect(got?.cases).toEqual([{caseId,periodStart,periodEndExclusive,workerLabel:'合成職員'}]);
    expect(got?.deadline).toBe(Date.parse(expiresAt));
    const q=ports(),a=await q.list();
    q.list.mockResolvedValueOnce(a).mockResolvedValueOnce({...a,cases:[{...a.cases[0],workerLabel:'変化'}]});
    expect(await ordinaryPayrollCandidateReader(q).list()).toBeNull();
    const z=ports(),b=await z.list();
    const secretCard={...b.cases[0],hourlyYen:'1600'};
    z.list.mockResolvedValueOnce({...b,cases:[secretCard]});
    expect(await ordinaryPayrollCandidateReader(z).list()).toBeNull();
  });
  it('rechecks a full adjacent page and carries only its authorized first and last cards',async()=>{
    const p=ports(),r=ordinaryPayrollCandidateReader(p);
    const seed=await p.list();
    const cases=Array.from({length:20},(_,i)=>({...seed.cases[0],
      caseId:'a0000000-0000-4000-8000-'+String(i+10).padStart(12,'0'),
      ...(i<5?{}:{periodStart:'2026-05-01',periodEndExclusive:'2026-06-01'})}));
    const nextCaseId=cases[19].caseId,previousCaseId=cases[0].caseId;
    const adjacent={...seed,cases,previousCaseId,nextCaseId};
    const after={direction:'after' as const,anchorCaseId:caseId};
    p.list.mockClear().mockResolvedValue(adjacent);
    expect(await r.list(after)).toMatchObject({previousCaseId,nextCaseId,cases:cases.map(v=>({caseId:v.caseId}))});
    expect(p.list.mock.calls).toEqual([[organizationId,after],[organizationId,after]]);
    expect(p.read).not.toHaveBeenCalled();
    for(const reply of [{...adjacent,previousCaseId:null},{...adjacent,nextCaseId:caseId},
      {...adjacent,previousCaseId:nextCaseId},{...adjacent,cases:cases.slice(1)},
      {...adjacent,cases:[cases[0],...cases.slice(2),cases[19]]},{...adjacent,cases:[...cases,seed.cases[0]]}]){
      p.list.mockResolvedValue(reply);
      expect(await r.list(after)).toBeNull();
    }
    p.list.mockResolvedValue(adjacent);
    expect(await r.list({direction:'after',anchorCaseId:previousCaseId})).toBeNull();
    expect(await r.list()).toBeNull();
    expect(await r.list({direction:'entry'})).toBeNull();
    p.list.mockResolvedValueOnce(adjacent).mockResolvedValueOnce({...adjacent,nextCaseId:null});
    expect(await r.list(after)).toBeNull();
    p.list.mockResolvedValueOnce(adjacent).mockResolvedValueOnce({...adjacent,cases:[...cases].reverse()});
    expect(await r.list(after)).toBeNull();
  });
  it('keeps the one-card entry and short first or last pages scoped to the current session',async()=>{
    const p=ports(),r=ordinaryPayrollCandidateReader(p),seed=await p.list();
    p.list.mockClear();
    expect((await r.list({direction:'entry'}))?.cases).toHaveLength(1);
    expect(p.list.mock.calls).toEqual([[organizationId,{direction:'entry'}],[organizationId,{direction:'entry'}]]);
    const before={direction:'before' as const,anchorCaseId:workspace.sessionId};
    p.list.mockResolvedValue({...seed,nextCaseId:caseId});
    expect(await r.list(before)).toMatchObject({previousCaseId:null,nextCaseId:caseId});
    const after={direction:'after' as const,anchorCaseId:workspace.sessionId};
    p.list.mockResolvedValue({...seed,previousCaseId:caseId});
    expect(await r.list(after)).toMatchObject({previousCaseId:caseId,nextCaseId:null});
    p.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
      .mockResolvedValueOnce({...workspace,sessionId:caseId});
    expect(await r.list(after)).toBeNull();
    p.list.mockClear();
    expect(await r.list({...after,anchorCaseId:'untrusted'})).toBeNull();
    expect(p.list).not.toHaveBeenCalled();
  });
});

describe('independent payroll source verification, synthetic server boundary', () => {
  const actionId = 'a0000000-0000-4000-8000-000000000005';
  const reviewId = 'a0000000-0000-4000-8000-000000000006';
  const requestId = 'a0000000-0000-4000-8000-000000000007';
  const token = 'x'.repeat(43);
  function card(stage: VerificationCard['stage'] = 'review'): VerificationCard {
    const f = frame();
    put(f,periodStart,13,10*3600);
    const proof = stage !== 'issue' && stage !== 'retrieve';
    const line = (required: number, proposed = required, credit = 0) => ({
      requiredUnits: String(required*36_000_000), proposedUnits: String(proposed*36_000_000),
      creditedUnits: String(credit*36_000_000),
    });
    return {
      status:'ready', stage, progress:'pending', kind:'initial', previous:null, pin, deadline:expiresAt,
      // Cross-checked against the same issued row in the SQL fixture.
      outputPin:stage==='retrieve'?'da553745a31bebc1dba9c58854c1dda4ed4ea37d43663b70a9139dffd4eb25ba':null,
      proofActionId:proof?actionId:null, reviewId:proof?reviewId:null, canReauthenticateWithPassword:proof,
      candidate:{ ...ready(f),status:'ready' },
      amount:{ version:'ordinary-second-bps-v1', workedSeconds:36000, dailySeconds:7200, additionalWeeklySeconds:0,
        over60Seconds:0, holidaySeconds:0, nightSeconds:3600, overtimeNightSeconds:3600, holidayNightSeconds:0,
        baseUnits:'576000000000', statutory:[line(800,640,160), line(0), line(0), line(400)],
        selected:[false,true,true], allowanceYen:500, expenseYen:150, grossYen:17540 },
    };
  }
  const handler = (native: VerificationCard, result: unknown = {status:'reviewed'}) => {
    const ports = {
      permitted:vi.fn(()=>true), workspace:vi.fn(async()=>workspace), read:vi.fn(async():Promise<unknown>=>native),
      proof:vi.fn(async()=>({token})), apply:vi.fn(async():Promise<unknown>=>result),
    };
    return { ...ports, web:payrollVerificationHandler(ports) };
  };
  function passwordForm() {
    const form = new FormData();
    form.set('password','synthetic');
    return form;
  }

  it('keeps the external review, approval, issue and retrieval on one independently calculated closed month', async () => {
    const evidence = card().candidate;
    evidence.money.sourceKind = 'external-confirmed';
    const stages = ['review','finalize','release','issue','retrieve'] as const;
    const responses = ['reviewed','finalized','released','issued','retrieved'] as const;
    const projected = {
      documentKind: 'external-confirmed-nonpayment-v1', recordId: reviewId, sourceKind: 'external-confirmed',
      sealVersion: evidence.frame.sealVersion, workedSeconds: 36000, grossYen: 17540, formalPayroll: false,
    };
    const id = (n: number) => 'a0000000-0000-4000-8000-' + String(n).padStart(12, '0');
    for (const [i, stage] of stages.entries()) {
      const person = { ...workspace, actorId: id(i + 20), sessionId: id(i + 30) };
      const p = ports();
      p.readWorkspace.mockResolvedValue(person);
      p.read.mockResolvedValue(evidence);
      const candidate = ordinaryPayrollCandidateReader(p);
      const deciding = i < 3;
      const item = {
        status: 'ready', sourceKind: 'external-confirmed', resultId: actionId, caseId,
        stage, progress: 'pending', deadline: expiresAt, canReauthenticateWithPassword: deciding,
        proofActionId: deciding ? actionId : null, reviewId: deciding ? id(i + 40) : null,
        workedSeconds: deciding ? 36000 : null, grossYen: deciding ? 17540 : null,
        pin: createHash('sha256').update('synthetic ' + stage).digest('hex'),
      };
      const reply = stage === 'retrieve' ? { status: 'retrieved', document: projected } : { status: responses[i] };
      const proof = vi.fn(async () => ({ token }));
      const apply = vi.fn(async () => reply);
      const external = externalPayrollVerificationHandler({
        permitted: p.permitted, workspace: p.readWorkspace, read: async () => item,
        comparison: candidate.readReceipt, proof, apply,
      });
      const inbox = await readVerificationInbox({
        enabled: p.permitted, list: candidate.list,
        assigned: (id, _source, guard) => external.readAssignment(id, guard),
      }, { direction: 'first' }, 'external');
      expect(inbox?.tasks).toEqual([{ caseId, periodStart, periodEndExclusive, workerLabel: '合成職員',
        stage, progress: 'pending', kind: 'external' }]);
      expect(p.read).not.toHaveBeenCalled();
      const detail = await external.read(caseId);
      expect(detail?.comparison.view).toMatchObject({
        status: 'internal-comparison', proposedGross: amount('17540'), workedSeconds: 36000, formalPayroll: false,
      });
      expect(p.read).toHaveBeenCalledTimes(2);
      expect(detail?.view).toMatchObject({ stage, sealVersion: 1, grossYen: deciding ? 17540 : null });
      expect(await external.dispatch(detail!.pin, id(i + 50), deciding ? passwordForm() : new FormData())).toEqual(reply);
      expect(proof).toHaveBeenCalledTimes(deciding ? 1 : 0);
      expect(apply).toHaveBeenCalledExactlyOnceWith({
        organizationId, resultId: actionId, stage, requestId: id(i + 50), pin: item.pin, token: deciding ? token : '',
      });
    }
  });
  it('refuses a different workspace before either source reads the requested case', async () => {
    const native = handler(card());
    const externalRead = vi.fn();
    const other = externalPayrollVerificationHandler({
      permitted: native.permitted, workspace: native.workspace, read: externalRead,
      comparison: vi.fn(), proof: native.proof, apply: native.apply,
    });
    const deny = vi.fn(() => false);
    expect(await native.web.read(caseId, deny)).toBeNull();
    expect(await other.readAssignment(caseId, deny)).toBeNull();
    expect(deny).toHaveBeenCalledTimes(2);
    expect(native.read).not.toHaveBeenCalled();
    expect(externalRead).not.toHaveBeenCalled();
  });
  it('matches each source component exactly and sends only the pinned decision and proof', async () => {
    const p = handler(card());
    const result = (await p.web.read(caseId))!;
    expect(result.view.proposedGross).toEqual(amount('17540'));
    expect(result.action).toEqual({stage:'review',progress:'pending',kind:'initial',sealVersion:1,
      canReauthenticateWithPassword:true,correction:null});
    expect(JSON.stringify(result.action)).not.toContain(reviewId);
    expect(await p.web.dispatch(result.pin,requestId,passwordForm())).toEqual({status:'reviewed'});
    expect(p.proof).toHaveBeenCalledWith('synthetic',{organizationId,decisionId:actionId,reviewId});
    expect(p.apply.mock.calls).toEqual([[{caseId,organizationId,stage:'review',pin,token,requestId}]]);
  });
  it('disagrees on a single interval, selected item, premium unit, credit, expense or fraction even if gross is unchanged',async()=>{
    const base=card().amount;
    for(const delta of [{dailySeconds:7199},{selected:[true,false,true]},{expenseYen:151},
      {statutory:[{...base.statutory[0],creditedUnits:'5759999999'},...base.statutory.slice(1)]},
      {baseUnits:'576000000001'},{grossYen:17540.1}]) {
      expect(await handler({...card(),amount:{...base,...delta}}).web.read(caseId)).toBeNull();
    }
    const external=card();
    external.candidate.money.sourceKind='external-confirmed';
    expect(await handler(external).web.read(caseId)).toBeNull();
    const short=card();
    short.candidate.money.statutory[0].proposedBps=0;
    expect(await handler(short).web.read(caseId)).toBeNull();
  });
  it('blocks caller-selected fields, stale materials and changed sessions including during reauthentication',async()=>{
    const p=handler(card());
    const receipt=(await p.web.read(caseId))!;
    for(const field of ['password','stage','grossYen','caseId']) {
      const form=passwordForm();form.append(field,'synthetic');
      expect(await p.web.dispatch(receipt.pin,requestId,form)).toEqual({status:'held'});
    }
    expect(p.proof).not.toHaveBeenCalled();
    p.read.mockResolvedValueOnce(card()).mockResolvedValueOnce({...card(),pin:'b'.repeat(64)});
    expect(await p.web.dispatch(receipt.pin,requestId,passwordForm())).toEqual({status:'held'});
    p.workspace.mockResolvedValueOnce({...workspace,sessionId:reviewId});
    expect(await p.web.dispatch(receipt.pin,requestId,passwordForm())).toEqual({status:'held'});
    p.permitted.mockReturnValue(false);
    expect(await p.web.read(caseId)).toBeNull();
    expect(await p.web.dispatch(receipt.pin,requestId,passwordForm())).toEqual({status:'held'});
    expect(p.apply).not.toHaveBeenCalled();
  });
  it('exposes the signed correction to the authorized reviewer and blocks a waiting stage',async()=>{
    const revised={...card('release'),kind:'adjustment' as const,previous:{workedSeconds:39600,grossYen:19940,changedDay:periodStart}};
    expect((await handler(revised).web.read(caseId))?.action.correction)
      .toEqual({secondsDifference:-3600,yenDifference:-2400,changedDay:periodStart});
    const p=handler({...card('issue'),progress:'waiting'});
    const receipt=(await p.web.read(caseId))!;
    expect(await p.web.dispatch(receipt.pin,requestId,new FormData())).toEqual({status:'held'});
    expect(p.apply).not.toHaveBeenCalled();
  });
  it('binds all corrected dates to one monthly difference, including a change during the proof',async()=>{
    const changedDays=[periodStart,'2026-06-28','2026-06-30'];
    const previous={workedSeconds:39600,grossYen:19940,changedDays};
    const revised={...card(),kind:'adjustment' as const,previous};
    const p=handler(revised);
    const receipt=(await p.web.read(caseId))!;
    expect(receipt.action.correction).toEqual({changedDays,secondsDifference:-3600,yenDifference:-2400});
    expect(JSON.stringify(receipt.action)).not.toMatch(/19940|39600|reviewId|proofActionId/);
    const single={workedSeconds:39600,grossYen:19940,changedDay:periodStart};
    p.read.mockResolvedValueOnce({...revised,previous:single});
    expect(await p.web.dispatch(receipt.pin,requestId,passwordForm())).toEqual({status:'held'});
    expect(p.proof).not.toHaveBeenCalled();
    p.read.mockResolvedValueOnce(revised).mockResolvedValueOnce({...revised,
      previous:{...previous,changedDays:[periodStart,'2026-06-29','2026-06-30']}});
    expect(await p.web.dispatch(receipt.pin,requestId,passwordForm())).toEqual({status:'held'});
    expect(p.proof).toHaveBeenCalledOnce();
    expect(p.apply).not.toHaveBeenCalled();
    expect(await p.web.dispatch(receipt.pin,requestId,passwordForm())).toEqual({status:'reviewed'});
    expect(p.apply.mock.calls).toEqual([[{caseId,organizationId,stage:'review',pin,token,requestId}]]);
  });
  it('assigns the hours to June and only the added weekly premium to July after one correction',async()=>{
    // Monday 29 June through Saturday 4 July. Both monthly frames see this
    // entire week. Only June is resealed. No work crosses a day boundary.
    const date='2026-06-29';
    function week(july:boolean,corrected:boolean) {
      const f=july?frame('2026-07-01','2026-08-01'):frame();
      f.sealVersion=july?3:corrected?4:2;
      if(july) f.caseId='a0000000-0000-4000-8000-000000000008';
      put(f,date,9,(corrected?8:7)*3600);
      if(corrected) {
        f.framePin='b'.repeat(64);
        f.actualDays.find(day=>day.workDate===date)!.sourcePin='c'.repeat(64);
      }
      for(const day of ['2026-06-30','2026-07-01','2026-07-02','2026-07-03'])put(f,day,9,8*3600);
      put(f,'2026-07-04',9,3600);
      return f;
    }
    const m=money();
    m.statutory[0].proposedBps=2500;
    m.allowances=[];m.expenses=[];
    const units=(yen:number)=>String(yen*36_000_000);
    for(const july of [false,true]){
      const prior=week(july,false),next=week(july,true);
      const issued={workedSeconds:(july?25:15)*3600,grossYen:july?40000:24000};
      expect(calculateOrdinaryPayrollCandidate(prior,m)).toMatchObject({
        status:'candidate',workedSeconds:issued.workedSeconds,proposedGross:amount(String(issued.grossYen)),
      });
      const earning=card();
      earning.kind='adjustment';
      earning.candidate={...ready(next,m),status:'ready'};
      earning.previous=july?{...issued,adjacentDays:[date]}:{...issued,changedDay:date};
      earning.amount={version:'ordinary-second-bps-v1',workedSeconds:(july?25:16)*3600,dailySeconds:0,
        additionalWeeklySeconds:july?3600:0,over60Seconds:0,holidaySeconds:0,nightSeconds:0,
        overtimeNightSeconds:0,holidayNightSeconds:0,baseUnits:units(july?40000:25600),
        statutory:[july?400:0,0,0,0].map(yen=>({requiredUnits:units(yen),proposedUnits:units(yen),creditedUnits:'0'})),
        selected:[],allowanceYen:0,expenseYen:0,grossYen:july?40400:25600};
      const result=await handler(earning).web.read(next.caseId);
      expect(result?.action.correction).toEqual(july
        ?{adjacentDays:[date],secondsDifference:0,yenDifference:400}
        :{changedDay:date,secondsDifference:3600,yenDifference:1600});
      next.actualDays=next.actualDays.filter(d=>d.workDate!==date);
      expect(await handler(earning).web.read(next.caseId)).toBeNull();
    }
  });
  it('separates verified adjacent days from resealed days and checks the entire calculation window',async()=>{
    const previous={workedSeconds:36000,grossYen:17540,adjacentDays:['2026-07-01','2026-07-05']};
    const revised={...card(),kind:'adjustment' as const,previous};
    expect((await handler(revised).web.read(caseId))?.action.correction)
      .toEqual({adjacentDays:previous.adjacentDays,secondsDifference:0,yenDifference:0});
    for(const adjacentDays of [[],['2026-06-30'],['2026-07-06'],['2026-07-01','2026-07-01'],['2026-07-02','2026-07-01']]){
      expect(await handler({...revised,previous:{...previous,adjacentDays}}).web.read(caseId)).toBeNull();
    }
    expect(await handler({...revised,previous:{...previous,changedDay:periodStart}}).web.read(caseId)).toBeNull();
    expect(await handler({...card('issue'),kind:'adjustment',previous}).web.read(caseId)).toBeNull();
  });
  it('keeps all multi-day dates in the same month and off the issuance and retrieval stages',async()=>{
    const last='2026-06-30';
    const previous={workedSeconds:36000,grossYen:17140,changedDays:[periodStart,last]};
    const revised={...card('release'),kind:'replacement' as const,previous};
    expect((await handler(revised).web.read(caseId))?.action.correction)
      .toEqual({changedDays:previous.changedDays,secondsDifference:0,yenDifference:400});
    for(const bad of [[],[last],[last,periodStart],[last,last],[periodStart,'2026-06-31'],
      ['2026-05-31',last],[periodStart,periodEndExclusive]]) {
      expect(await handler({...revised,previous:{...previous,changedDays:bad}}).web.read(caseId)).toBeNull();
    }
    expect(await handler({...revised,previous:{...previous,changedDay:last}}).web.read(caseId)).toBeNull();
    for(const stage of ['issue','retrieve'] as const) {
      expect(await handler({...card(stage),kind:'adjustment',previous}).web.read(caseId)).toBeNull();
    }
  });
  it('records issuance without file disclosure or implicit retry on an interrupted transport',async()=>{
    const p=handler(card('issue'),{status:'issued'});
    const receipt=(await p.web.read(caseId))!;
    expect(await p.web.dispatch(receipt.pin,requestId,new FormData())).toEqual({status:'issued'});
    expect(p.proof).not.toHaveBeenCalled();
    p.apply.mockRejectedValueOnce(new Error('private detail'));
    expect(await p.web.dispatch(receipt.pin,requestId,new FormData())).toEqual({status:'unknown'});
    expect(p.apply).toHaveBeenCalledTimes(2);
  });
  it('accepts a fully confirmed nonwork month after a correction and keeps independent fixed items',async()=>{
    for(const fixed of [false,true]){
      const current = card('release');
      const m = money();
      if (!fixed) m.allowances=[];
      current.candidate={...ready(frame(),m),status:'ready'};
      current.kind='adjustment';
      current.previous={workedSeconds:36000,grossYen:17540,changedDay:periodStart};
      current.amount={...current.amount,workedSeconds:0,dailySeconds:0,nightSeconds:0,overtimeNightSeconds:0,
        baseUnits:'0',statutory:current.amount.statutory.map(()=>({requiredUnits:'0',proposedUnits:'0',creditedUnits:'0'})),
        allowanceYen:fixed?500:0,grossYen:fixed?500:0,selected:fixed?[false,true,true]:[]};
      expect((await handler(current).web.read(caseId))?.action.correction).toEqual({
        changedDay:periodStart,secondsDifference:-36000,yenDifference:fixed?-17040:-17540,
      });
      current.candidate.frame.actualDays[0].explicitNonwork=false;
      expect(await handler(current).web.read(caseId)).toBeNull();
    }
  });
  const gross={status:'retrieved',caseId,actionPin:pin,document:{documentKind:'ordinary-calculation-nonpayment-v1',
    recordId:reviewId,workedSeconds:36000,grossYen:17540}};
  const summary={documentKind:'ordinary-calculation-nonpayment-v2' as const,sealVersion:1,overtimeSeconds:7200};
  const retrieved={...gross,document:{...summary,recordId:reviewId,workedSeconds:36000,grossYen:17800}};
  function t03():VerificationCard {
    const base=card('retrieve');
    const f=frame();
    put(f,periodStart,9,36000);
    const duty=f.actualDays[0].duties[0];
    const start=duty.span.startSecond;
    duty.span.endSecond=start+11*3600;
    duty.evidence=[
      {reference:'am',kind:'confirmed-attendance',startSecond:start,endSecond:start+5*3600},
      {reference:'break',kind:'confirmed-break',startSecond:start+5*3600,endSecond:start+6*3600},
      {reference:'pm',kind:'confirmed-attendance',startSecond:start+6*3600,endSecond:start+11*3600},
    ];
    const m=money();
    m.statutory[0].proposedBps=2500;
    m.allowances=[{...m.allowances[2],amountYen:'1000',creditCategory:null}];
    m.expenses=[];
    const statutory=[800,0,0,0].map(yen=>({
      requiredUnits:String(yen*36_000_000),proposedUnits:String(yen*36_000_000),creditedUnits:'0',
    }));
    return {...base,outputSummary:summary,candidate:{...ready(f,m),status:'ready'},
      outputPin:'a04bf6f6163ac9351b9fba9acc3b69b29f48da48bedb6255b307dc6e720b6987',
      amount:{...base.amount,nightSeconds:0,overtimeNightSeconds:0,statutory,
        selected:[true],allowanceYen:1000,expenseYen:0,grossYen:17800}};
  }
  function terminalCard(seconds: 30|60|90): VerificationCard {
    const f=frame();
    put(f,periodStart,9,28800+seconds);
    const prior=t03();
    const roundingPin='b'.repeat(64);
    const m={...prior.candidate.money,roundingMode:'confirmed-final-yen-ceiling' as const,roundingPin};
    const premium=String(seconds*1600*2500);
    const {grossUnits,grossYen}={
      30:{grossUnits:'497400000000',grossYen:13817},
      60:{grossUnits:'498000000000',grossYen:13834},
      90:{grossUnits:'498600000000',grossYen:13850},
    }[seconds];
    const statutory=[{requiredUnits:premium,proposedUnits:premium,creditedUnits:'0'},...prior.amount.statutory.slice(1)];
    return {...card(),outputSummary:{...summary,overtimeSeconds:seconds},candidate:{...ready(f,m),status:'ready'},
      amount:{...prior.amount,version:'ordinary-final-ceiling-v1',workedSeconds:28800+seconds,dailySeconds:seconds,
        baseUnits:String((28800+seconds)*1600*10000),statutory,grossUnits,grossYen,roundingPin}};
  }
  it('binds a terminal amount to its raw units, policy, template and independent calculation',async()=>{
    const native=terminalCard(30);
    const p=handler(native);
    const before=(await p.web.read(caseId))!;
    expect(before.view).toMatchObject({proposedGross:amount('41450','3'),finalGrossYen:13817});
    expect(JSON.stringify(before)).not.toContain('b'.repeat(64));
    const old=native.amount;
    if(old.version!=='ordinary-final-ceiling-v1')throw new Error('Missing policy');
    for(const patch of [{grossUnits:'497400000001'},{grossYen:13816},{grossYen:13818},
      {roundingPin:'a'.repeat(64)},{version:'ordinary-second-bps-v1'}] as const) {
      p.read.mockResolvedValue({...native,amount:{...old,...patch}});
      expect(await p.web.read(caseId)).toBeNull();
    }
    expect(await handler({...native,outputSummary:undefined}).web.read(caseId)).toBeNull();
    p.read.mockResolvedValue({...native,amount:{...old,roundingPin:pin},
      candidate:{...native.candidate,money:{...native.candidate.money,roundingPin:pin}}});
    expect(await p.web.dispatch(before.pin,requestId,passwordForm())).toEqual({status:'held'});
    expect(p.apply).not.toHaveBeenCalled();
  });
  it('issues only the checked whole yen and subtracts the previous final amount without rounding the delta',async()=>{
    const current=terminalCard(30);
    const row=['ordinary-calculation-nonpayment-v2',reviewId,1,28830,30,13817].join(',');
    const issued={...current,stage:'retrieve' as const,proofActionId:null,reviewId:null,canReauthenticateWithPassword:false,
      outputPin:createHash('sha256').update(row).digest('hex')};
    const doc={...retrieved,document:{...retrieved.document,workedSeconds:28830,overtimeSeconds:30,grossYen:13817}};
    const p=handler(issued,doc);
    const before=(await p.web.read(caseId))!;
    const result=await p.web.dispatch(before.pin,requestId,new FormData());
    expect(result).toMatchObject({status:'download',csv:expect.stringContaining(row)});
    expect(verificationCsv(issued,{...doc,document:{...doc.document,grossYen:13818}})).toBeNull();
    const prev=terminalCard(60);
    const adjusted={...terminalCard(90),kind:'adjustment' as const,outputSummary:undefined,
      previous:{workedSeconds:prev.amount.workedSeconds,grossYen:prev.amount.grossYen,changedDay:periodStart}};
    expect((await handler(adjusted).web.read(caseId))?.action.correction)
      .toEqual({changedDay:periodStart,secondsDifference:30,yenDifference:16});
  });
  it('T48 reconciles T03 against the protected v2 RPC, web receipt and exact CSV without releasing an ID on read',async()=>{
    for(const kind of ['initial','replacement'] as const) {
      const p=handler({...t03(),kind},retrieved);
      const before=(await p.web.read(caseId))!;
      expect(before.action.outputSummary).toEqual(summary);
      expect(before.view.proposedGross).toEqual(amount('17800'));
      expect(JSON.stringify(before.action)).not.toContain(reviewId);
      expect(await p.web.dispatch(before.pin,requestId,new FormData())).toEqual({
        status:'download',receipt:{...summary,recordId:reviewId},
        csv:'document_kind,record_id,seal_version,worked_seconds,overtime_seconds,gross_yen\r\n'
          +'ordinary-calculation-nonpayment-v2,'+reviewId+',1,36000,7200,17800\r\n',
      });
    }
  });
  it('exports the daily and additional weekly total once even when both contribute to a month above 60 hours',async()=>{
    const current=t03();
    const f=frame();
    for(const i of [1,2,3,4,5,8,9,10,11,12])put(f,'2026-06-'+String(i).padStart(2,'0'),7,14*3600);
    put(f,'2026-06-06',9,8*3600);
    put(f,'2026-06-15',9,10*3600);
    current.candidate.frame=f;
    const statutory=[24000,8000,0,0].map(yen=>({
      requiredUnits:String(yen*36_000_000),proposedUnits:String(yen*36_000_000),creditedUnits:'0',
    }));
    // 62 daily + 8 additional weekly = 70 h. The 10 h over 60 h are already counted.
    current.amount={...current.amount,statutory,workedSeconds:568800,dailySeconds:223200,
      additionalWeeklySeconds:28800,over60Seconds:36000,baseUnits:'9100800000000',grossYen:285800};
    current.outputSummary={...summary,overtimeSeconds:252000};
    const row=[summary.documentKind,reviewId,1,568800,252000,285800].join(',');
    current.outputPin=createHash('sha256').update(row).digest('hex');
    const p=handler(current,{...retrieved,document:{...retrieved.document,
      workedSeconds:568800,overtimeSeconds:252000,grossYen:285800}});
    const before=(await p.web.read(caseId))!;
    expect(before.action.outputSummary?.overtimeSeconds).toBe(252000);
    expect(await p.web.dispatch(before.pin,requestId,new FormData())).toMatchObject({
      status:'download',receipt:{overtimeSeconds:252000},csv:expect.stringContaining(row+'\r\n'),
    });
  });
  it('rejects another template, seal, final record, duration or amount and rechecks the v2 card after acquisition',async()=>{
    const issued=t03();
    for(const change of [{sealVersion:2},{overtimeSeconds:14400},{documentKind:'ordinary-calculation-nonpayment-v1'},
      {recordId:reviewId},{label:'=x'}]) {
      const bad=handler(issued);
      bad.read.mockResolvedValue({...issued,outputSummary:{...summary,...change}});
      expect(await bad.web.read(caseId)).toBeNull();
    }
    expect(await handler({...issued,kind:'adjustment'}).web.read(caseId)).toBeNull();
    for(const change of [{recordId:requestId},{sealVersion:2},{workedSeconds:35999},{overtimeSeconds:14400},
      {grossYen:17799},{documentKind:'ordinary-calculation-nonpayment-v1'},{label:'=x'}]) {
      expect(verificationCsv(issued,{...retrieved,document:{...retrieved.document,...change}})).toBeNull();
    }
    expect(verificationCsv({...issued,outputSummary:undefined},retrieved)).toBeNull();
    expect(verificationCsv({...card('retrieve'),outputSummary:summary},gross)).toBeNull();
    const p=handler(issued,retrieved);
    const before=(await p.web.read(caseId))!;
    const form=new FormData();form.set('template',summary.documentKind);
    expect(await p.web.dispatch(before.pin,requestId,form)).toEqual({status:'held'});
    expect(p.apply).not.toHaveBeenCalled();
    p.read.mockResolvedValueOnce(issued).mockResolvedValueOnce({...issued,outputSummary:undefined});
    expect(await p.web.dispatch(before.pin,requestId,new FormData())).toEqual({status:'unknown'});
  });
  it('requires live retrieval permission after dispatch and matches the exact case, action, template and amount',async()=>{
    const p=handler(card('retrieve'),gross);
    const receipt=(await p.web.read(caseId))!;
    expect(await p.web.dispatch(receipt.pin,requestId,new FormData())).toEqual({status:'download',
      csv:'document_kind,record_id,worked_seconds,gross_yen\r\nordinary-calculation-nonpayment-v1,'+reviewId+',36000,17540\r\n'});
    p.read.mockResolvedValueOnce(card('retrieve')).mockResolvedValueOnce({status:'denied'});
    expect(await p.web.dispatch(receipt.pin,requestId,new FormData())).toEqual({status:'unknown'});
    p.read.mockResolvedValueOnce(card('retrieve')).mockResolvedValueOnce({...card('retrieve'),outputPin:pin});
    expect(await p.web.dispatch(receipt.pin,requestId,new FormData())).toEqual({status:'unknown'});
    expect(await handler({...card('retrieve'),outputPin:null}).web.read(caseId)).toBeNull();
    expect(await handler({...card('issue'),outputPin:pin}).web.read(caseId)).toBeNull();
    for(const invalid of [{...gross,caseId:actionId},{...gross,actionPin:'b'.repeat(64)},
      {...gross,document:{...gross.document,recordId:requestId}},
      {...gross,document:{...gross.document,grossYen:17541}},{...gross,document:{...gross.document,label:'=x'}}]) {
      expect(verificationCsv(card('retrieve'),invalid)).toBeNull();
    }
  });
  it('keeps the second adjustment relative to the immediately preceding final record on review and download',async()=>{
    // Synthetic gross records G0=13,540, G1=19,540, G2=17,540.
    // The first adjustment was +6,000. Only G2-G1 belongs in the new output.
    const pending=handler({...card(),kind:'adjustment',
      previous:{workedSeconds:39600,grossYen:19540,changedDay:periodStart}});
    expect((await pending.web.read(caseId))?.action.correction).toEqual({
      changedDay:periodStart,secondsDifference:-3600,yenDifference:-2000,
    });
    const document={documentKind:'ordinary-adjustment-nonpayment-v1',priorRecordId:reviewId,revisedRecordId:requestId,
      workedSecondsDifference:-3600,grossYenDifference:-2000};
    const row=[document.documentKind,reviewId,requestId,-3600,-2000].join(',');
    const current={...card('retrieve'),kind:'adjustment' as const,outputPin:createHash('sha256').update(row).digest('hex')};
    const p=handler(current,{...gross,document});
    const before=(await p.web.read(caseId))!;
    expect(before.action.correction).toBeNull();
    expect(await p.web.dispatch(before.pin,requestId,new FormData())).toEqual({status:'download',
      csv:'document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference\r\n'+row+'\r\n'});
    for(const change of [{priorRecordId:actionId},{workedSecondsDifference:7200,grossYenDifference:4000},
      {grossYenDifference:11540},{grossYen:17540}]) {
      expect(verificationCsv(current,{...gross,document:{...document,...change}})).toBeNull();
    }
  });
  it('an issued predecessor permits only signed adjustment rows, including proved zero',()=>{
    const revised={...card('retrieve'),kind:'adjustment' as const};
    expect(verificationCsv(revised,gross)).toBeNull();
    for(const delta of [-1,0,1]){
      const document={documentKind:'ordinary-adjustment-nonpayment-v1', priorRecordId:reviewId, revisedRecordId:requestId,
        workedSecondsDifference:delta*3600,grossYenDifference:delta*2000};
      const row=[document.documentKind,reviewId,requestId,delta*3600,delta*2000].join(',');
      const outputPin=createHash('sha256').update(row).digest('hex');
      const bound={...revised,outputPin};
      if(delta===-1)expect(outputPin).toBe('a1f0f4dfac5919589bff6c08bb362bb0544b44411b4ed0d587f70c075af651c4');
      expect(verificationCsv(bound,{...gross,document})).toBe(
        'document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference\r\n'
        +row+'\r\n');
      expect(verificationCsv(card('retrieve'),{...gross,document})).toBeNull();
      expect(verificationCsv(revised,{...gross,document})).toBeNull();
      for(const change of [{revisedRecordId:reviewId},{priorRecordId:actionId},{revisedRecordId:actionId},
        {workedSecondsDifference:delta*3600+1},{grossYenDifference:delta*2000+1}]) {
        expect(verificationCsv(bound,{...gross,document:{...document,...change}})).toBeNull();
      }
    }
  });
});

describe('isolated ordinary recalculation #455', () => {
  type Ports = Parameters<typeof runOrdinaryRecalculation>[0];
  function service(effect: 'time' | 'payroll' = 'time') {
    const active: Ports['authority'] = async phase => ({
      channel: 'job', capability: 'recalculate', mode: 'formal', modeVersion: 2, resultVersion: 1,
      actor: { active: true, officeMembership: true, grants: ['recalculate'] },
      target: { tenantMatches: true, sameOffice: true, isSelf: false },
      stage: phase === 'admit' ? { phase } : { phase, expectedModeVersion: 2, expectedResultVersion: 1 },
    });
    const input = ready();
    const job = { status: 'claimed', lease: organizationId, caseId, effect, basis: pin,
      modeVersion: 2, sealVersion: 1, attempt: 3, lagMs: 40, formalRecalculation: 'not-attested' };
    const observed = effect === 'time' ? { status: 'ready', expiresAt, frame: input.frame } : input;
    return {
      active, input, job, authority: vi.fn(active), claim: vi.fn(async () => job),
      read: vi.fn<Ports['read']>(async () => observed),
      finish: vi.fn<Ports['finish']>(async (_, decision) => ({ status: decision.status })),
    };
  }
  it.each(['time', 'payroll'] as const)('matches all full calculation fields after 50 changes for %s', async effect => {
    const s = service(effect);
    const { frame: f, money: m } = s.input;
    for (let i=1; i<=50; i++) {
      const d = f.actualDays[0];
      d.sourcePin = i.toString(16).padStart(64, '0');
      d.duties[0].dutyVersion = '1:' + i;
      d.duties[0].span.endSecond++;
      d.duties[0].evidence[0].endSecond++;
      d.workedSeconds++; f.sealedWorkedSeconds++;
    }
    const full = effect === 'time' ? calculateOrdinaryCandidate(f) : calculateOrdinaryPayrollCandidate(f, m);
    const digest = createHash('sha256').update(JSON.stringify([
      'ordinary-v1', effect, pin, f.framePin, effect === 'time' ? null : pin, full,
    ])).digest('hex');
    expect(await runOrdinaryRecalculation(s)).toEqual({ status: 'candidate', retries: 2, lagMs: 40 });
    expect(s.finish).toHaveBeenCalledWith(s.job, { status: 'candidate', digest });
    expect(s.finish).toHaveBeenCalledTimes(1);
    expect(s.read).toHaveBeenCalledTimes(2);
  });
  it.each(['admit','execute','commit'] as const)('requires current authority at %s', async phase => {
    const s = service();
    s.authority.mockImplementation(async current => current === phase ? null : s.active(current));
    expect((await runOrdinaryRecalculation(s)).status).toBe('unavailable');
    expect(s.finish).not.toHaveBeenCalled();
    if (phase !== 'commit') expect(s.read).not.toHaveBeenCalled();
  });
  it('holds an adjacent change even when the total and seal stay the same', async () => {
    const s = service('payroll');
    s.read.mockResolvedValueOnce(s.input).mockImplementationOnce(async () => {
      s.input.frame.actualDays.at(-1)!.sourcePin = 'b'.repeat(64);
      return s.input;
    });
    expect((await runOrdinaryRecalculation(s)).status).toBe('held');
    expect(s.finish).toHaveBeenCalledWith(s.job, { status: 'held' });
  });
  it('distinguishes transient read failure from held evidence, without exception details', async () => {
    const s = service();
    s.read.mockRejectedValueOnce(new Error('private'));
    expect(await runOrdinaryRecalculation(s)).toEqual({ status: 'failed', retries: 2, lagMs: 40 });
    expect(s.finish).toHaveBeenCalledWith(s.job, { status: 'failed' });
  });
  it('never retries a commit whose disposition is unknown', async () => {
    const s = service();
    s.finish.mockRejectedValueOnce(new Error('private'));
    expect((await runOrdinaryRecalculation(s)).status).toBe('unavailable');
    expect(s.finish).toHaveBeenCalledTimes(1);
  });
  it('does not trust an outdated lease or a changed seal', async () => {
    const s = service();
    s.finish.mockResolvedValueOnce({ status: 'stale' });
    expect((await runOrdinaryRecalculation(s)).status).toBe('stale');
    s.job.sealVersion++;
    expect((await runOrdinaryRecalculation(s)).status).toBe('unavailable');
    expect(s.finish).toHaveBeenCalledTimes(1);
  });
  const request = { modeVersion: 2, after: null, size: 1 };
  function pageFixture() {
    const time = service(), payroll = service('payroll');
    const targets = [
      { caseId, effect: 'time', sealVersion: 1, targetId: workspace.actorId },
      { caseId, effect: 'payroll', sealVersion: 1, targetId: workspace.sessionId },
    ];
    const page = { status: 'scanned', modeVersion: 2, after: caseId, count: 1, pending: 2, failed: 0,
      candidates: 0, unavailable: 0, maxLagMs: 12, due: targets };
    return {
      time, payroll, page, admission: vi.fn(() => time.active('admit')), scan: vi.fn(async () => page),
      open: vi.fn(async ({ effect }: { effect: string }) => effect === 'time' ? time : payroll),
    };
  }
  it('drives each due target once and returns counters without private targets or frames', async () => {
    const p = pageFixture();
    expect(await reconcileOrdinaryPage(p, request)).toEqual({
      status: 'scanned', after: caseId, before: { count: 1, candidates: 0, incomplete: 0, pending: 2, failed: 0 },
      attempted: 2, results: { candidate: 2, stale: 0, unavailable: 0, held: 0, failed: 0, idle: 0 }, lagMs: 40, retries: 4,
    });
    expect(p.open).toHaveBeenCalledTimes(2);
    expect(p.time.finish).toHaveBeenCalledTimes(1);
    expect(p.payroll.finish).toHaveBeenCalledTimes(1);
  });
  it('keeps independent targets working on failed delivery and leaves the interrupted one for a later sweep', async () => {
    const p = pageFixture();
    p.open.mockRejectedValueOnce(new Error('private'));
    expect(await reconcileOrdinaryPage(p, request)).toMatchObject({ results: { candidate: 1, unavailable: 1 } });
    expect(p.time.claim).not.toHaveBeenCalled();
    expect(p.payroll.finish).toHaveBeenCalledTimes(1);
  });
  it('checks the original generation and seal before attempting to consume an old page', async () => {
    const p = pageFixture();
    const allowed = await p.time.active('admit');
    if (!allowed) throw Error('Expected active job');
    p.time.authority.mockResolvedValueOnce({ ...allowed, modeVersion: 3 });
    p.page.due[1].sealVersion++;
    expect(await reconcileOrdinaryPage(p, request)).toMatchObject({ results: { unavailable: 2 } });
    expect(p.time.claim).not.toHaveBeenCalled();
    expect(p.payroll.claim).not.toHaveBeenCalled();
  });
  it('refuses a different effect or case after a lease race', async () => {
    const p = pageFixture();
    p.time.job.effect = 'payroll';
    p.payroll.job.caseId = organizationId;
    expect(await reconcileOrdinaryPage(p, request)).toMatchObject({ results: { stale: 2 } });
    expect(p.time.read).not.toHaveBeenCalled();
    expect(p.payroll.finish).not.toHaveBeenCalled();
  });
  it('declines a stopped or out-of-range scan without opening it', async () => {
    const p = pageFixture();
    p.admission.mockResolvedValueOnce(null);
    for (const size of [1, 0, 21, 0.5]) {
      expect(await reconcileOrdinaryPage(p, { ...request, size })).toEqual({ status: 'unavailable' });
    }
    expect(p.scan).not.toHaveBeenCalled();
  });
  it('rejects duplicate targets, duplicate effects, stale and non-advancing cursors before consuming a page', async () => {
    const p = pageFixture();
    p.page.due[1].targetId = p.page.due[0].targetId;
    expect(await reconcileOrdinaryPage(p, request)).toEqual({ status: 'unavailable' });
    p.page.due[1].targetId = workspace.sessionId;
    p.page.due[1].effect = 'time';
    expect(await reconcileOrdinaryPage(p, request)).toEqual({ status: 'unavailable' });
    p.page.due[1].effect = 'payroll';
    expect(await reconcileOrdinaryPage(p, { ...request, after: caseId })).toEqual({ status: 'unavailable' });
    p.page.modeVersion++;
    expect(await reconcileOrdinaryPage(p, request)).toEqual({ status: 'unavailable' });
    expect(p.open).not.toHaveBeenCalled();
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
