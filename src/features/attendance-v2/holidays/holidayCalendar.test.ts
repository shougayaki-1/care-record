import { describe, expect, it } from 'vitest';
import { classifyHolidayAtMinute } from './holidayCalendar';

type Calendar = Parameters<typeof classifyHolidayAtMinute>[2];
type Day = Calendar['days'][number];
const scope = {
  employerId: 'employer-1', workerId: 'worker-1',
  calendarRevision: 'calendar-r1', ruleRevision: 'rules-r1', scheduleRevision: 'roster-r1',
} as const;

function at(dateJst: string, hour = '00', minute = '00') {
  return Date.parse(dateJst + 'T' + hour + ':' + minute + ':00+09:00') / 60_000;
}

function day(dateJst: string, attributes: Partial<Day> = {}): Day {
  return {
    dateJst, evidenceRef: 'evidence-' + dateJst,
    basis: 'shift_designation', statutoryHoliday: false, scheduledHoliday: false,
    publicHoliday: false, officeHoliday: false, specialPremiumDay: false, ...attributes,
  };
}

const originalDate = '2026-12-13';
const replacementDate = '2026-12-15';
const approved: Calendar = {
  scope, state: 'approved', adjustments: [],
  days: [
    day(originalDate, { statutoryHoliday: true, basis: 'fixed_weekday' }),
    day('2026-12-14'),
    day(replacementDate, { basis: 'rule_designation' }),
    day('2026-12-19', { scheduledHoliday: true }),
    day('2026-12-23', { publicHoliday: true, officeHoliday: true, specialPremiumDay: true }),
  ],
};
const transfer = {
  kind: 'predesignated_substitute', verification: 'trusted_adapter_verified', scope, evidenceRef: 'transfer-1',
  originalDateJst: originalDate, replacementDateJst: replacementDate,
  originalDayRef: 'evidence-' + originalDate, replacementDayRef: 'evidence-' + replacementDate,
  decidedAtMinute: at('2026-12-10'),
} as const;

function classify(date: string, snapshot: Calendar = approved) {
  return classifyHolidayAtMinute(at(date), scope, snapshot);
}

describe('holiday calendar classification (#296)', () => {
  it('distinguishes statutory and scheduled holidays; labels do not designate a holiday (T30–33 classification only)', () => {
    expect(classify(originalDate)).toMatchObject({ kind: 'statutory_holiday', statutoryHoliday: true, scheduledHoliday: false });
    expect(classify('2026-12-19')).toMatchObject({ kind: 'scheduled_holiday', statutoryHoliday: false, scheduledHoliday: true });
    expect(classify('2026-12-23')).toMatchObject({
      kind: 'workday', statutoryHoliday: false, scheduledHoliday: false,
      tags: { publicHoliday: true, officeHoliday: true, specialPremiumDay: true },
    });
  });

  it('classifies each instant on its own JST day across an overnight duty (R06 classification only)', () => {
    expect(classifyHolidayAtMinute(at(originalDate, '23', '59'), scope, approved)).toMatchObject({
      kind: 'statutory_holiday', dateJst: originalDate,
    });
    expect(classifyHolidayAtMinute(at('2026-12-14'), scope, approved)).toMatchObject({
      kind: 'workday', dateJst: '2026-12-14',
    });
    expect(classifyHolidayAtMinute(NaN, scope, approved)).toEqual({ status: 'held', dateJst: null, reason: 'invalid_instant' });
  });

  it('moves only a designated statutory holiday when trusted evidence verifies both pinned dates in advance', () => {
    const withTransfer: Calendar = { ...approved, adjustments: [transfer] };
    expect(classify(originalDate, withTransfer)).toMatchObject({
      kind: 'workday', statutoryHoliday: false, adjustment: { kind: 'predesignated_substitute', role: 'original' },
    });
    expect(classify(replacementDate, withTransfer)).toMatchObject({
      kind: 'statutory_holiday', statutoryHoliday: true, adjustment: { kind: 'predesignated_substitute', role: 'replacement' },
    });
    expect(classify(originalDate)).toMatchObject({ kind: 'statutory_holiday' });
  });

  it('shows retrospective rest separately and does not move either holiday classification', () => {
    const rest: Calendar = { ...approved, adjustments: [{
      ...transfer, kind: 'retroactive_rest', decidedAtMinute: at(originalDate, '20'),
      originalDutyEndedAtMinute: at(originalDate, '19'),
    }] };
    expect(classify(originalDate, rest)).toMatchObject({
      kind: 'statutory_holiday', adjustment: { kind: 'retroactive_rest', role: 'original' },
    });
    expect(classify(replacementDate, rest)).toMatchObject({
      kind: 'workday', adjustment: { kind: 'retroactive_rest', role: 'replacement' },
    });
  });

  it.each([
    ['entirely elapsed', '2027-02-01'],
    ['partly occupied by the original duty', '2027-02-02'],
  ])('holds both dates when the compensatory rest date %s', (_, restDate) => {
    const original = '2027-01-31';
    const independent = '2027-02-03';
    const calendar: Calendar = {
      ...approved,
      days: [day(original, { statutoryHoliday: true }), day(restDate), day(independent, { scheduledHoliday: true })],
      adjustments: [{
        ...transfer, kind: 'retroactive_rest',
        originalDateJst: original, replacementDateJst: restDate,
        originalDayRef: 'evidence-' + original, replacementDayRef: 'evidence-' + restDate,
        originalDutyEndedAtMinute: at('2027-02-02', '06'), decidedAtMinute: at('2027-02-02', '07'),
      }],
    };
    for (const dateJst of [original, restDate]) {
      expect(classify(dateJst, calendar)).toEqual({ status: 'held', dateJst, reason: 'unverified_adjustment' });
    }
    expect(classify(independent, calendar)).toMatchObject({ status: 'classified', kind: 'scheduled_holiday', adjustment: null });
  });

  it('supports an entire compensatory rest date beginning exactly when the prior duty ends', () => {
    const rest: Calendar = { ...approved, adjustments: [{
      ...transfer, kind: 'retroactive_rest',
      originalDutyEndedAtMinute: at(replacementDate), decidedAtMinute: at(replacementDate, '01'),
    }] };
    expect(classify(originalDate, rest)).toMatchObject({
      kind: 'statutory_holiday', adjustment: { kind: 'retroactive_rest', role: 'original' },
    });
    expect(classify(replacementDate, rest)).toMatchObject({
      kind: 'workday', adjustment: { kind: 'retroactive_rest', role: 'replacement' },
    });
  });

  it('holds instead of substituting on late, unverified, wrong-scope, stale, or missing counterpart evidence', () => {
    const invalid = [
      { ...transfer, decidedAtMinute: at(originalDate) }, { ...transfer, verification: 'unverified' as const },
      { ...transfer, scope: { ...scope, workerId: 'other-worker' } },
      { ...transfer, scope: { ...scope, ruleRevision: 'rules-r0' } },
      { ...transfer, scope: { ...scope, scheduleRevision: 'roster-r0' } },
      { ...transfer, replacementDayRef: 'superseded-day-ref' },
      { ...transfer, replacementDateJst: '2026-02-30' },
    ];
    for (const change of invalid) {
      expect(classify(originalDate, { ...approved, adjustments: [change] })).toMatchObject({
        status: 'held', reason: 'unverified_adjustment',
      });
    }
    const missing = { ...approved, days: approved.days.filter(row => row.dateJst !== replacementDate), adjustments: [transfer] };
    expect(classify(originalDate, missing)).toMatchObject({ status: 'held', reason: 'unverified_adjustment' });
  });

  it('holds both sides of a conflicting pair and leaves independent dates unchanged', () => {
    const collision = { ...transfer, originalDateJst: replacementDate, replacementDateJst: '2026-12-19', evidenceRef: 'transfer-2' };
    const overlap = { ...approved, adjustments: [transfer, collision] };
    for (const date of [originalDate, replacementDate, '2026-12-19']) {
      expect(classify(date, overlap)).toMatchObject({ status: 'held', reason: 'conflicting_evidence' });
    }
    expect(classify('2026-12-14', overlap)).toMatchObject({ status: 'classified', kind: 'workday' });
  });

  it('holds draft/stale snapshots, unknown day decisions, and duplicated dates', () => {
    expect(classify(originalDate, { ...approved, state: 'draft' })).toMatchObject({ status: 'held', reason: 'unapproved_calendar' });
    expect(classify(originalDate, { ...approved, scope: { ...scope, calendarRevision: 'calendar-r0' } }))
      .toMatchObject({ status: 'held', reason: 'stale_calendar' });
    expect(classify('2026-12-20')).toMatchObject({ status: 'held', reason: 'unknown_day' });
    expect(classify(originalDate, { ...approved, days: [day(originalDate, { statutoryHoliday: null })] }))
      .toMatchObject({ status: 'held', reason: 'unknown_day' });
    expect(classify(originalDate, { ...approved, days: [...approved.days, day(originalDate)] }))
      .toMatchObject({ status: 'held', reason: 'conflicting_evidence' });
  });
});

describe('exact native adjustment chronology (backward-compatible #296)',()=>{
  const micros=(d:string,h='00',m='00')=>BigInt(at(d,h,m))*BigInt(60_000_000);
  const {decidedAtMinute:legacyMinute,...nativeTransfer}=transfer;
  void legacyMinute;
  const one=BigInt(1);
  it('predesignated decision one microsecond before JST midnight moves only the statutory holiday; equality or later holds',()=>{
    const cutoff=micros(originalDate);
    const positive:Calendar={...approved,adjustments:[{...nativeTransfer,decidedAtEpochMicroseconds:String(cutoff-one)}]};
    expect(classify(originalDate,positive)).toMatchObject({status:'classified',kind:'workday'});
    expect(classify(replacementDate,positive)).toMatchObject({status:'classified',kind:'statutory_holiday'});
    for(const decision of [cutoff,cutoff+one]){
      const bad:Calendar={...approved,adjustments:[{...nativeTransfer,decidedAtEpochMicroseconds:String(decision)}]};
      expect(classify(originalDate,bad)).toMatchObject({status:'held',reason:'unverified_adjustment'});
    }
  });
  it('retrospective rest requires a complete remaining JST day at microsecond precision; no statutory transfer',()=>{
    const boundary=micros(replacementDate);
    const rest:Calendar={...approved,adjustments:[{...nativeTransfer,kind:'retroactive_rest',
      decidedAtEpochMicroseconds:String(boundary+one),originalDutyEndedAtEpochMicroseconds:String(boundary)}]};
    expect(classify(originalDate,rest)).toMatchObject({status:'classified',kind:'statutory_holiday'});
    expect(classify(replacementDate,rest)).toMatchObject({status:'classified',kind:'workday'});
    const crossed:Calendar={...rest,adjustments:[{...nativeTransfer,kind:'retroactive_rest',
      decidedAtEpochMicroseconds:String(boundary+one),originalDutyEndedAtEpochMicroseconds:String(boundary+one)}]};
    expect(classify(replacementDate,crossed)).toMatchObject({status:'held',reason:'unverified_adjustment'});
    const chronology:Calendar={...rest,adjustments:[{...nativeTransfer,kind:'retroactive_rest',
      decidedAtEpochMicroseconds:String(boundary-one),originalDutyEndedAtEpochMicroseconds:String(boundary)}]};
    expect(classify(originalDate,chronology)).toMatchObject({status:'held',reason:'unverified_adjustment'});
  });
  it.each(['001','-0','1.2','1e6','+123','9999999999999999999','123\n','',undefined,null])('invalid or missing exact instant %s is held',bad=>{
    const got={...approved,adjustments:[{...nativeTransfer,decidedAtEpochMicroseconds:bad}]} as unknown as Calendar;
    expect(classify(originalDate,got)).toMatchObject({status:'held',reason:'unverified_adjustment'});
  });
  it('refuses mixed precision and preserves old minute inputs unchanged',()=>{
    const mixed={...approved,adjustments:[{...transfer,decidedAtEpochMicroseconds:String(micros(originalDate)-one)}]} as unknown as Calendar;
    expect(classify(originalDate,mixed)).toMatchObject({status:'held',reason:'unverified_adjustment'});
    const endMixed={...approved,adjustments:[{...nativeTransfer,kind:'retroactive_rest',
      decidedAtEpochMicroseconds:String(micros(replacementDate)),
      originalDutyEndedAtMinute:at(replacementDate)}]} as unknown as Calendar;
    expect(classify(originalDate,endMixed)).toMatchObject({status:'held',reason:'unverified_adjustment'});
    expect(classify(originalDate,{...approved,adjustments:[transfer]})).toMatchObject({status:'classified',kind:'workday'});
  });
});
