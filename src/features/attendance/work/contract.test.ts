import { describe,expect,it } from 'vitest';
import { workMutation,workQuery } from './contract';
import { clock,clockSeconds,dateShift,duration,jstInput,monthRange } from './format';
import { destinations, listLocation } from '../navigation';
import { staffRelatedQuery, staffReturnHref } from '@/features/people/staffLocation';
import { payrollHref, payrollLocation, payrollReturnQuery } from '../payroll/location';
import { sourceReturnHref, staffAttendanceHref, workRecalculationHref, workSourceHref } from './sourceLocation';

const staff='28800000-0000-4000-8000-000000000021';
const request='28800000-0000-4000-8000-000000000071';
const event={operation:'event',pin:'a'.repeat(64),request,staff,date:'2026-12-31',employee:true};
const accepts = (command:unknown)=>workMutation.safeParse({...event,command}).success;

describe('authorized work sources and their return coordinates', () => {
  const recordId = '28800000-0000-4000-8000-000000000073';
  const clientId = '28800000-0000-4000-8000-000000000074';
  const internal = { kind: 'internal', recordId, clientId: null, origin: null } as const;
  const visit = { ...internal, kind: 'visit', clientId } as const;
  const day = '2027-01-07';
  const range = 'start=2027-01-01&end=2027-02-01';
  const payroll = {
    month: '2027-01', staff: 'all', filter: 'all', page: 2, status: 'finalized' as const,
    row: [staff, '28800000-0000-4000-8000-000000000075', '2026-12-16', '2027-01-16'].join('/'),
    statement: '28800000-0000-4000-8000-000000000076',
  };
  const url = (href: string | null) => new URL(href!, 'https://example.invalid');

  it('keeps the authorized work context into recalculation and back, including the original closing range', () => {
    const original = destinations.work + '?' + range + '&staff=' + staff + '&workMode=closing&view=list'
      + '&closeStart=2027-02-01&closeEnd=2027-03-01&' + payrollReturnQuery(payroll) + '&secret=private';
    const route = url(workRecalculationHref(day, original));
    expect(route.pathname).toBe(destinations.recalculation);
    expect(route.searchParams.get('fromWork')).toBe('work');
    expect(route.searchParams.get('day')).toBe(day);
    expect(route.searchParams.get('staff')).toBe(staff);
    expect(route.searchParams.get('closeStart')).toBe('2027-02-01');
    expect(route.searchParams.get('closeEnd')).toBe('2027-03-01');
    expect(route.searchParams.get('workMode')).toBe('closing');
    expect(route.searchParams.has('secret')).toBe(false);
    expect(payrollLocation(route.searchParams)).toEqual(payroll);
    const back = url(sourceReturnHref(route.searchParams));
    expect(back.pathname).toBe(destinations.work);
    expect(Object.fromEntries(back.searchParams)).toEqual(
      Object.fromEntries(Array.from(route.searchParams.entries()).filter(([key]) => key !== 'fromWork')));
    expect(workRecalculationHref(day, destinations.self + '?' + range)).toBeNull();
    expect(workRecalculationHref(day, destinations.work + '?' + range + '&staff=invalid')).toBeNull();
  });

  it.each([destinations.self, destinations.personal])('keeps the personal day and view on %s', path => {
    const href = path + '?' + range + '&view=list&statementMonth=2026-11&staff=' + staff + '&q=private&returnTo=//other&stepup=1';
    const source = url(workSourceHref(internal, day, href));
    expect(source.pathname).toBe('/app/internal-work');
    expect(source.hash).toBe('#internal-' + recordId);
    expect(source.searchParams.get('month')).toBe('2027-01');
    expect(source.href).not.toMatch(/private|staff|returnTo|stepup/);
    const back = url(sourceReturnHref(source.searchParams));
    expect(back.pathname).toBe(path);
    expect(back.searchParams.get('statementMonth')).toBe('2026-11');
    expect(Object.fromEntries(back.searchParams)).toEqual({ ...monthRange('2027-01'), day, view: 'list', statementMonth: '2026-11' });
  });

  it('keeps cross-month source dates separate from the selected payroll day and filter', () => {
    const source = url(workSourceHref({ ...internal, origin: '2026-12-31' }, '2027-01-01', payrollHref(payroll)));
    expect(source.searchParams.get('month')).toBe('2026-12');
    const back = url(sourceReturnHref(source.searchParams));
    expect(back.pathname).toBe(destinations.payroll);
    expect(payrollLocation(back.searchParams)).toEqual({ ...payroll, day: '2027-01-01' });
  });

  it('returns from a visit via the exact employee and workday to the original register row', () => {
    const href = destinations.work + '?' + range + '&staff=' + staff + '&page=2&view=calendar&' + payrollReturnQuery(payroll);
    const source = url(workSourceHref(visit, '2027-01-05', href));
    expect(source.pathname).toBe('/app/record/' + clientId);
    expect(source.searchParams.get('reportId')).toBe(recordId);
    expect(source.searchParams.get('draftKey')).toBeTruthy();
    const back = url(sourceReturnHref(source.searchParams));
    expect(back.pathname).toBe(destinations.work);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ staff, page: '2', day: '2027-01-05', view: 'calendar' });
    expect(payrollLocation(back.searchParams)).toEqual(payroll);
    expect(back.searchParams.has('draftKey') || back.searchParams.has('reportId')).toBe(false);
    const settings = url(staffAttendanceHref('2027-01-05', href));
    expect(settings.pathname).toBe('/app/staff/attendance');
    expect(settings.searchParams.get('staff')).toBe(staff);
    expect(sourceReturnHref(settings.searchParams)).toBe(back.pathname + back.search);
    expect(staffAttendanceHref(day, destinations.self)).toBeNull();
  });

  it('preserves only validated work mode and the original closing coordinates when correcting an outside dependency', () => {
    const href = destinations.work + '?' + range + '&staff=' + staff +
      '&workMode=closing&closeStart=2027-02-01&closeEnd=2027-03-01';
    const source = url(workSourceHref(visit, day, href));
    const back = url(sourceReturnHref(source.searchParams));
    expect(Object.fromEntries(back.searchParams)).toMatchObject({
      staff, day, workMode:'closing', closeStart:'2027-02-01', closeEnd:'2027-03-01',
    });
    for (const suffix of ['&closeEnd=2027-04-01', '&workMode=unknown', '&closeStart=2027-13-01']) {
      const sanitized = url(sourceReturnHref(new URLSearchParams(source.searchParams.toString()+suffix)));
      expect(sanitized.searchParams.has('closeStart')).toBe(false);
      expect(sanitized.searchParams.has('closeEnd')).toBe(false);
    }
  });


  it('returns from work originals or recalculation to the same validated staff origin without arbitrary URLs', () => {
    const params = new URLSearchParams(range);
    params.set('staff', staff);
    params.set('day', day);
    for (const [key, value] of staffRelatedQuery(staff, '2027-01')) params.set(key, value);
    params.set('returnTo', 'https://example.invalid');
    const href = destinations.work + '?' + params;
    for (const route of [workSourceHref(visit, day, href), workSourceHref(internal, day, href),
      workRecalculationHref(day, href), staffAttendanceHref(day, href)]) {
      const source = url(route);
      expect(source.searchParams.get('originStaff')).toBe(staff);
      const back = url(sourceReturnHref(source.searchParams));
      expect(back.pathname).toBe(destinations.work);
      expect(back.searchParams.get('from')).toBe('staff');
      expect(back.searchParams.get('originMonth')).toBe('2027-01');
      expect(back.searchParams.has('returnTo')).toBe(false);
      expect(staffReturnHref(back.searchParams, staff)).toBe('/app/staff?staff=' + staff + '&pane=basic&month=2027-01');
      expect(staffReturnHref(back.searchParams, undefined)).toBeNull();
    }
  });

  it.each([
    ['&originStaff=' + staff, null], ['&originMonth=2027-12', null],
    ['&from=staff', null], ['&staff=' + staff, null],
    ['', 'different'], ['', 'bad-month'], ['', 'other-from'],
  ])('drops ambiguous or incompatible staff origin coordinates (%s / %s)', (suffix, change) => {
    const params = new URLSearchParams(range);
    params.set('staff', staff);
    params.set('day', day);
    for (const [key, value] of staffRelatedQuery(staff, '2027-01')) params.set(key, value);
    if (change === 'different') params.set('originStaff', '28800000-0000-4000-8000-000000000022');
    if (change === 'bad-month') params.set('originMonth', '2027-13');
    if (change === 'other-from') params.set('from', 'unknown');
    const search = new URLSearchParams(params + suffix);
    const safe = url(listLocation(destinations.work, search));
    for (const key of ['from','originStaff','originMonth']) expect(safe.searchParams.has(key)).toBe(false);
    // The selected work route's existing list coordinates are retained. Other
    // personal/salary routes never use a management staff-origin transport.
    expect(safe.searchParams.get('day')).toBe(day);
    expect(url(listLocation(destinations.self, params)).searchParams.has('originStaff')).toBe(false);
    const source = url(workSourceHref(internal, day, destinations.work + '?' + search));
    expect(source.searchParams.has('originStaff')).toBe(false);
  });

  it('never substitutes an internal record for a visit, or a guessed route for an absent ID', () => {
    expect(workSourceHref({ ...visit, clientId: null }, day, destinations.self)).toBeNull();
    expect(workSourceHref({ ...visit, recordId: null }, day, destinations.self)).toBeNull();
    expect(workSourceHref({ ...internal, recordId: null }, day, destinations.self)).toBeNull();
    expect(workSourceHref({ ...internal, clientId }, day, destinations.self)).toBeNull();
    const source = url(workSourceHref(visit, day, 'https://other.invalid' + destinations.self + '?' + range));
    expect(sourceReturnHref(source.searchParams)).toBeNull();
    for (const search of ['fromWork=//invalid', 'fromWork=work', 'fromWork=personal&fromWork=self',
      'fromWork=self&day=2027-01-08', 'fromWork=self&start=2027-01-08&end=2027-02-01', 'fromWork=payroll']) {
      expect(sourceReturnHref(new URLSearchParams(search + '&day=' + day))).toBeNull();
    }
  });
});

describe('JST dates, partial work and original precision',()=>{
  it('keeps midnight, 24:00 and second precision independent of local browser time',()=>{
    expect(jstInput('2026-12-31T14:59:59Z')).toBe('2026-12-31T23:59:59');
    expect(jstInput('2026-12-31T15:00:00Z')).toBe('2027-01-01T00:00:00');
    for (const second of [0,1,60,3599,3601,86399,86400]) expect(clockSeconds(clock(second))).toBe(second);
    expect(clockSeconds('24:00:01')).toBeNaN();
    expect(duration(3601)).toBe('1時間1秒');
    expect(duration(-91)).toBe('−1分31秒');
    expect(duration(0)).toBe('0分');
    expect(duration(null)).toBe('未確認');
  });
  it('produces a half-open period even in leap months and across a year',()=>{
    expect(monthRange('2026-12',1)).toEqual({start:'2027-01-01',end:'2027-02-01'});
    expect(dateShift('2028-03-01',-1)).toBe('2028-02-29');
    const q={start:'2026-12-01',end:'2027-02-01',employee:false,selected:staff,group:'',page:0,filter:''};
    expect(workQuery.safeParse(q).success).toBe(true);
    expect(workQuery.safeParse({...q,end:'2027-02-02'}).success).toBe(false);
    expect(workQuery.safeParse({...q,start:q.end}).success).toBe(false);
  });
  it('accepts true corrections and rejects implicit changes to the source or the amount of time',()=>{
    const cmd={kind:'work',verb:'submit',start:82800,end:86400,reason:'勤務終了後に申し送り'};
    expect(accepts(cmd)).toBe(true);
    expect(accepts({...cmd,end:0})).toBe(false);
    expect(accepts({...cmd,reason:'  '})).toBe(false);
    expect(accepts({...cmd,eventId:staff})).toBe(false);
    expect(accepts({...cmd,approved:true})).toBe(false);
    expect(accepts({...cmd,start:0,end:1,continuityId:staff})).toBe(true);
    expect(accepts({...cmd,start:3600,end:21600,continuityPin:event.pin})).toBe(true);
    expect(accepts({...cmd,start:3600,end:21600,separateDuty:true})).toBe(true);
    expect(accepts({...cmd,kind:'break',continuityPin:event.pin})).toBe(false);
    expect(accepts({...cmd,continuityPin:event.pin,separateDuty:true})).toBe(false);
    expect(accepts({...cmd,continuityPin:staff})).toBe(false);
    const continued={...cmd,start:0,end:21600,continueAtMidnight:true};
    expect(accepts(continued)).toBe(true);
    expect(accepts({...continued,start:1})).toBe(false);
    expect(accepts({...continued,separateDuty:true})).toBe(false);
    expect(accepts({...continued,continuityId:staff})).toBe(false);
    expect(accepts({...continued,continuityPin:event.pin})).toBe(false);
    expect(accepts({...continued,previousStaff:staff})).toBe(false);
    expect(accepts({verb:'remand',eventId:staff,reason:''})).toBe(false);
  });
  it('keeps an explicit none declaration distinct from missing external information',()=>{
    const cmd={kind:'external',verb:'submit'};
    expect(accepts({...cmd,intervals:[]})).toBe(true);
    expect(accepts(cmd)).toBe(false);
    const line={startSecond:8,endSecond:86400,scheduledStatus:'scheduled',contractOrder:'unknown'};
    expect(accepts({...cmd,intervals:[line]})).toBe(true);
    expect(accepts({...cmd,intervals:[{...line,endSecond:8}]})).toBe(false);
    expect(accepts({...cmd,intervals:[{...line,staffName:'private'}]})).toBe(false);
    expect(accepts({...cmd,intervals:[],verb:'resubmit',eventId:staff})).toBe(false);
  });
  it('requires a specific employee and two distinct days for any paired holiday change',()=>{
    const valid=(command:unknown)=>workMutation.safeParse({operation:'settings',request,pin:event.pin,command}).success;
    const pair={kind:'holiday_pair',effectiveFrom:'2027-01-03',replacement:'2027-01-04',staffId:staff,reason:'振替'};
    expect(valid({...pair,action:'predesignated_substitute'})).toBe(true);
    expect(valid({...pair,action:'restore',replacement:pair.effectiveFrom})).toBe(false);
    expect(valid({...pair,action:'retroactive_rest',staffId:undefined})).toBe(false);
    expect(valid({...pair,action:'restore',reason:' '})).toBe(false);
    expect(valid({...pair,action:'predesignated_substitute',decidedAt:'2026-12-01'})).toBe(false);
  });
  it('requires a confirmed target or check and rejects mismatched leave limits',()=>{
    const valid=(command:unknown)=>workMutation.safeParse({operation:'settings',request,pin:event.pin,command}).success;
    const term={staffId:staff,effectiveFrom:'2026-12-01',until:'2027-01-01'};
    const limit={...term,kind:'limit',general:false};
    expect(valid(limit)).toBe(false);
    expect(valid({...limit,cap:0})).toBe(true);
    expect(valid({...limit,target:36000,holdExcess:true})).toBe(false);
    expect(valid({...limit,cap:0,holdExcess:true})).toBe(true);
    expect(valid({...limit,general:true,holdExcess:true})).toBe(true);
    expect(valid({...limit,cap:1800,holdExcess:'true'})).toBe(false);
    expect(valid({...limit,run:4,until:'2027-01-02'})).toBe(false);
    const leave={...term,kind:'grant',type:'statutory',label:'年次有給休暇',paid:true,dayMinutes:480,minutes:960,hourly:480};
    expect(valid(leave)).toBe(true);
    expect(valid({...leave,paid:false})).toBe(false);
    expect(valid({...leave,hourly:966})).toBe(false);
  });
});
