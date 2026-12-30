/**
 * #281 §11 R21, N12–13 / #283. Arithmetic only, not an authorization
 * boundary. The native provider must supply independent current approved
 * sources and seal, with a second authoritative read before any disclosure.
 * Reuse the existing #283/#296 kernels, never a second ordinary calculator.
 */
import { z } from 'zod';
import { normalizeDuty } from '../comparison-service/kernels/normalizeDuty';
import { compareDutyBoundaries, type DutyPart } from '../comparison-service/kernels/compareDutyBoundaries';
import { classifyHolidayAtMinute } from '../holidays/holidayCalendar';

const second = z.number().int().safe();
const pin = z.string().length(64).regex(/^[a-f0-9]{64}$/u);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const key = z.string().min(1).max(160).regex(/^[A-Za-z0-9:_-]+$/u).refine(v=>v.trim()===v);
const version = z.number().int().positive().safe();
const span = z.object({ startSecond: second, endSecond: second }).strict();
const evidence = span.extend({ reference: key, kind: z.enum(['confirmed-attendance','confirmed-task','confirmed-break']) }).strict();
const duty = z.object({ dutyId: key, dutyVersion: key, span, evidence: z.array(evidence).min(1).max(128) }).strict();
const actualDay = z.object({ workDate: date, sourcePin: pin,
  sourceKind: z.enum(['manual','confirmed-nonwork','visit-duty','visit-duty-nonwork']), workedSeconds: second.nonnegative(), explicitNonwork: z.boolean(),
  duties: z.array(duty).max(16) }).strict();
const externalDay = z.object({ workDate: date, sourcePin: pin, kind: z.enum(['no-external-work','intervals']) }).strict();

const holidayScope = z.object({ employerId: key, workerId: key, calendarRevision: pin,
  ruleRevision: key, scheduleRevision: pin }).strict();
const holidayDay = z.object({ dateJst: date, evidenceRef: key, basis: z.enum(['fixed_weekday','shift_designation','rule_designation']),
  statutoryHoliday: z.boolean(), scheduledHoliday: z.boolean(), publicHoliday: z.boolean(),
  officeHoliday: z.boolean(), specialPremiumDay: z.boolean() }).strict();
const exactMicros=z.string().regex(/^-?(?:0|[1-9][0-9]{0,18})$/u).refine(v=>v!=='-0'&&!v.endsWith('\n')&&!v.endsWith('\r')&&!v.endsWith('\u2028')&&!v.endsWith('\u2029'));
const scheduleDayPin=z.object({day:date,version}).strict();
const adjustmentBase = z.object({ verification: z.literal('trusted_adapter_verified'), scope: holidayScope,
  evidenceRef: key, originalDateJst: date, replacementDateJst: date, originalDayRef: key,
  replacementDayRef: key, decidedAtEpochMicroseconds: exactMicros });
const adjustment = z.discriminatedUnion('kind', [
  adjustmentBase.extend({ kind: z.literal('predesignated_substitute') }).strict(),
  adjustmentBase.extend({ kind: z.literal('retroactive_rest'), originalDutyEndedAtEpochMicroseconds: exactMicros }).strict(),
]);

export const ordinaryCalculationFrameSchema = z.object({
  caseId: z.uuid(), framePin: pin, sealVersion: version, periodStart: date, periodEndExclusive: date,
  sealedWorkedSeconds: second.nonnegative(),
  window: span,
  rule: z.object({ regime: z.literal('ordinary'), ruleVersion: version, contextVersion: version,
    weekStartsOn: z.union([z.literal(0),z.literal(1),z.literal(2),z.literal(3),z.literal(4),z.literal(5),z.literal(6)]),
    dailyLimitSeconds: z.literal(28800), weeklyLimitSeconds: z.union([z.literal(144000),z.literal(158400)]),
    nightWindow: z.object({ startSecond: z.literal(79200), endSecond: z.literal(18000) }).strict(),
    monthlyOvertimePeriod: z.object({ startDay: z.number().int().min(1).max(28) }).strict(),
    crossWeekAllocation: z.literal('unresolved'), payrollBoundaryAllocation: z.literal('unresolved'),
  }).strict(),
  calendar: z.object({ scope: holidayScope, state: z.literal('approved'),
    days: z.array(holidayDay).min(1).max(80), adjustments: z.array(adjustment).max(80),
    scheduleApprovalPins:z.array(scheduleDayPin).max(80).optional(),scheduleVersionPins:z.array(scheduleDayPin).max(80).optional() }).strict(),
  actualDays: z.array(actualDay).min(1).max(80),
  externalDays: z.array(externalDay).min(1).max(80),
}).strict();

export type OrdinaryCalculationFrame = z.infer<typeof ordinaryCalculationFrameSchema>;
type Span = z.infer<typeof span>;
export type OrdinaryCalculationReason = 'actual'|'coverage'|'external'|'rule'|'calendar'|'schedule'|'boundary'|'period'|'versions';
export type OrdinaryCalculationMeasure = Readonly<{ seconds: number; intervals: readonly Span[] }>;
type Measures = Readonly<{
  worked: OrdinaryCalculationMeasure; daily: OrdinaryCalculationMeasure;
  additionalWeekly: OrdinaryCalculationMeasure; ordinaryOvertime: OrdinaryCalculationMeasure;
  statutoryHoliday: OrdinaryCalculationMeasure; night: OrdinaryCalculationMeasure;
  overtimeNight: OrdinaryCalculationMeasure; holidayNight: OrdinaryCalculationMeasure;
  monthlyOver60: OrdinaryCalculationMeasure;
}>;
export type OrdinaryCalculationView =
  | Readonly<{ status:'held'; reason:OrdinaryCalculationReason; periodStart:string; periodEndExclusive:string }>
  | (Readonly<{ status:'candidate'; periodStart:string; periodEndExclusive:string; formalPayroll:false }> & Measures);

const DAY=86400;
const WEEK=7*DAY;
const OVER_60=60*3600;
const jstDate = (s:number) => new Date((s+9*3600)*1000).toISOString().slice(0,10);
function midnight(s:string):number|null {
  const t=Date.parse(s+'T00:00:00+09:00')/1000;
  return Number.isSafeInteger(t) && jstDate(t)===s ? t : null;
}
function monthBoundary(day:string, offset:number, startDay:number):number {
  const year=Number(day.slice(0,4)), month=Number(day.slice(5,7));
  const shifted=new Date(Date.UTC(year, month-1+offset,startDay)).toISOString().slice(0,10);
  const found=midnight(shifted);
  if(found===null) throw new RangeError('month-boundary');
  return found;
}
const validSpan=(s:Span)=>Number.isSafeInteger(s.startSecond)&&Number.isSafeInteger(s.endSecond)&&s.startSecond<s.endSecond;
function clipped(xs:readonly Span[],bounds:Span):Span[] {
  const result:Span[]=[];
  for(const x of xs) {
    const startSecond=Math.max(x.startSecond,bounds.startSecond),endSecond=Math.min(x.endSecond,bounds.endSecond);
    if(startSecond<endSecond) result.push({startSecond,endSecond});
  }
  return result;
}
function measure(xs:readonly Span[]):OrdinaryCalculationMeasure {
  const intervals:Span[]=[];
  for(const s of xs) {
    const last=intervals.at(-1);
    if(last?.endSecond===s.startSecond) last.endSecond=s.endSecond;
    else intervals.push({...s});
  }
  return {seconds:intervals.reduce((n,s)=>n+s.endSecond-s.startSecond,0),intervals};
}
const sameSpans=(a:readonly Span[],b:readonly Span[])=>a.length===b.length&&a.every((s,i)=>s.startSecond===b[i].startSecond&&s.endSecond===b[i].endSecond);
function intersect(a:readonly Span[], b:readonly Span[]):Span[] {
  const result:Span[]=[];let i=0,j=0;
  while(i<a.length&&j<b.length) {
    const startSecond=Math.max(a[i].startSecond,b[j].startSecond),endSecond=Math.min(a[i].endSecond,b[j].endSecond);
    if(startSecond<endSecond) result.push({startSecond,endSecond});
    if(a[i].endSecond<=b[j].endSecond)i++;else j++;
  }return result;
}

/** Complete monthly fixed start-day accrual periods, then the whole adjacent
 * JST weeks needed to calculate D/U. Never substitute a calendar month if the
 * confirmed monthly overtime start is different. */
export function requiredOrdinaryWindow(periodStart:string,periodEndExclusive:string,weekStartsOn:number,monthlyStartDay:number) {
  const start=midnight(periodStart), end=midnight(periodEndExclusive);
  if(start===null||end===null||start>=end||periodStart.slice(-2)!=='01'||monthBoundary(periodStart,1,1)!==end
    ||!Number.isInteger(weekStartsOn)||weekStartsOn<0||weekStartsOn>6
    ||!Number.isInteger(monthlyStartDay)||monthlyStartDay<1||monthlyStartDay>28) return null;
  // If the configured threshold period starts after day 1, the reporting
  // month intersects two entire monthly accrual periods.
  const offsets=monthlyStartDay===1?[0]:[-1,0];
  const overtimePeriods=offsets.map(i=>({startSecond:monthBoundary(periodStart,i,monthlyStartDay),
    endSecond:monthBoundary(periodStart,i+1,monthlyStartDay)}));
  const first=overtimePeriods[0].startSecond,last=overtimePeriods.at(-1)!.endSecond;
  const weekStart=(s:number)=>s-((new Date((s+9*3600)*1000).getUTCDay()-weekStartsOn+7)%7)*DAY;
  const startSecond=weekStart(first),lastWeek=weekStart(last),endSecond=lastWeek===last?lastWeek:lastWeek+WEEK;
  return {window:{startSecond,endSecond},overtimePeriods};
}

export function calculateOrdinaryCandidate(f:OrdinaryCalculationFrame):OrdinaryCalculationView {
  const periodStart=f.periodStart,periodEndExclusive=f.periodEndExclusive;
  const hold=(reason:OrdinaryCalculationReason):OrdinaryCalculationView=>({status:'held',reason,periodStart,periodEndExclusive});
  // Payroll and replay can call the calculator without the Web reader.
  if(!ordinaryCalculationFrameSchema.shape.rule.safeParse(f.rule).success)return hold('rule');
  const required=requiredOrdinaryWindow(periodStart,periodEndExclusive,f.rule.weekStartsOn,f.rule.monthlyOvertimePeriod.startDay);
  if(!required||!sameSpans([required.window],[f.window]))return hold('period');
  const period={startSecond:midnight(periodStart)!,endSecond:midnight(periodEndExclusive)!};
  const dates:string[]=[];
  for(let s=f.window.startSecond;s<f.window.endSecond;s+=DAY)dates.push(jstDate(s));
  if(f.actualDays.length!==dates.length||f.actualDays.some((d,i)=>d.workDate!==dates[i]))return hold('coverage');
  if(f.externalDays.length!==dates.length||f.externalDays.some((d,i)=>d.workDate!==dates[i]||d.kind!=='no-external-work'))return hold('external');
  if(f.calendar.days.length!==dates.length||f.calendar.days.some((d,i)=>d.dateJst!==dates[i])
    ||f.calendar.scope.ruleRevision!==String(f.rule.ruleVersion))return hold('calendar');
  // Approval-time pins are not inferred from the current roster. The
  // third-wave native consumer independently verifies exact per-day
  // versions; duplicate, missing, extra or stale projections hold again
  // here before the arithmetic. Legacy fixed/rule input remains compatible.
  const shiftDates=f.calendar.days.filter(d=>d.basis==='shift_designation').map(d=>d.dateJst);
  const approval=f.calendar.scheduleApprovalPins,current=f.calendar.scheduleVersionPins;
  if(shiftDates.length||approval!==undefined||current!==undefined){
    if(!approval||!current||approval.length!==shiftDates.length||current.length!==shiftDates.length
      ||approval.some((p,i)=>p.day!==shiftDates[i]||current[i].day!==p.day||current[i].version!==p.version))return hold('schedule');
  }
  const calendarKinds=new Map<number,'statutory_holiday'|'scheduled_holiday'|'workday'>();
  for(const day of dates){
    const at=midnight(day)!;
    const c=classifyHolidayAtMinute(at/60,f.calendar.scope,f.calendar);
    if(c.status!=='classified')return hold('calendar');
    calendarKinds.set(at,c.kind);
  }
  const parts:DutyPart[]=[];const seen=new Set<string>();let sealedWorked=0;
  for(const day of f.actualDays){
    const at=midnight(day.workDate)!;
    if(day.explicitNonwork){
      if(day.duties.length||day.workedSeconds!==0||!['confirmed-nonwork','visit-duty-nonwork'].includes(day.sourceKind))return hold('actual');
      continue;
    }
    if(!['manual','visit-duty'].includes(day.sourceKind)||day.duties.length===0||day.workedSeconds<=0)return hold('actual');
    let worked=0;
    for(const d of day.duties){
      if(seen.has(d.dutyId)||!validSpan(d.span)||d.span.startSecond<at||d.span.endSecond>at+DAY)return hold('boundary');
      seen.add(d.dutyId);
      const actual=normalizeDuty({...d.span,dutyId:d.dutyId,coverage:'complete',evidence:d.evidence});
      if(actual.status!=='comparison-only'||actual.unknownSeconds!==0)return hold('actual');
      // An actual task overriding a claimed break needs the authoritative
      // conflict resolution, not a payroll-side inference.
      if(actual.restInterruptedSeconds!==0)return hold('actual');
      worked+=actual.workedSeconds;
      for(const p of actual.parts){
        if(p.kind==='unknown')return hold('actual');
        parts.push({startSecond:p.startSecond,endSecond:p.endSecond,dutyStartSecond:p.dutyStartSecond,dutyId:p.dutyId,kind:p.kind});
      }
    }
    if(worked!==day.workedSeconds)return hold('actual');
    if(at>=period.startSecond&&at<period.endSecond)sealedWorked+=worked;
  }
  if(sealedWorked!==f.sealedWorkedSeconds)return hold('versions');
  const result=compareDutyBoundaries({coverage:'complete',window:f.window,parts,
    weekStartsOn:f.rule.weekStartsOn,nightWindow:{startHour:f.rule.nightWindow.startSecond/3600,endHour:f.rule.nightWindow.endSecond/3600},
    dailyLimitSeconds:f.rule.dailyLimitSeconds,weeklyLimitSeconds:f.rule.weeklyLimitSeconds,
    classifyHolidayOnJstDay:(at)=>calendarKinds.get(at)??null});
  if(result.status!=='comparison-only'||result.holidays.status!=='comparison-only')return hold('actual');
  // Unresolved legal weekly allocation may not select a favorable candidate.
  // Same actual intervals and both existing kernel outcomes must coincide.
  const a=result.startedWeek,b=result.calendarWeek;
  if(!sameSpans(a.additionalWeekly.intervals,b.additionalWeekly.intervals)
    ||!sameSpans(a.ordinaryOvertimeCandidate.intervals,b.ordinaryOvertimeCandidate.intervals))return hold('boundary');
  const over:Span[]=[];
  for(const accrual of required.overtimePeriods){
    let cumulative=0;
    for(const x of clipped(a.ordinaryOvertimeCandidate.intervals,accrual)){
      const duration=x.endSecond-x.startSecond;
      const excessStart=x.startSecond+Math.min(duration,Math.max(0,OVER_60-cumulative));
      if(excessStart<x.endSecond)over.push({startSecond:excessStart,endSecond:x.endSecond});
      cumulative+=duration;
    }
  }
  const view=(xs:readonly Span[])=>measure(clipped(xs,period));
  return {status:'candidate',formalPayroll:false,periodStart,periodEndExclusive,
    worked:view(result.worked.intervals),daily:view(a.daily.intervals),
    additionalWeekly:view(a.additionalWeekly.intervals),ordinaryOvertime:view(a.ordinaryOvertimeCandidate.intervals),
    statutoryHoliday:view(result.holidays.statutory.intervals),night:view(result.night.intervals),
    overtimeNight:view(intersect(a.ordinaryOvertimeCandidate.intervals,result.night.intervals)),
    holidayNight:view(result.holidays.statutoryNightOverlap.intervals),monthlyOver60:view(over)};
}
