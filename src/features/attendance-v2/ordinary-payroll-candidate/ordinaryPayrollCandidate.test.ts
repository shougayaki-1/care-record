import { describe, expect, it, vi } from 'vitest';
import { requiredOrdinaryWindow, type OrdinaryCalculationFrame } from '../ordinary-calculation/calculateOrdinaryCandidate';
import {
  calculateOrdinaryPayrollCandidate, ordinaryPayrollMoneySchema, payrollCategories,
  type OrdinaryPayrollMoney,
} from './calculateOrdinaryPayrollCandidate';
import { ordinaryPayrollCandidateReader } from './ordinaryPayrollCandidateReader';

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
function frame(): OrdinaryCalculationFrame {
  const {window}=requiredOrdinaryWindow(periodStart,periodEndExclusive,1,1)!;
  const days=Array.from({length:(window.endSecond-window.startSecond)/86400},(_,i)=>jstDate(window.startSecond+i*86400));
  return {caseId,framePin:pin,sealVersion:1,periodStart,periodEndExclusive,sealedWorkedSeconds:0,window,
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
    list:vi.fn(async()=>({status:'ready',cases:[{caseId,periodStart,periodEndExclusive,expiresAt,workerLabel:'合成職員'}]})),
    read:vi.fn(async():Promise<unknown>=>ready())};
}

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
});
