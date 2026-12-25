import { describe, expect, it, vi } from 'vitest';
import { readOwnHolidayCalendar, readOwnHolidayCalendarEntry, type OwnHolidayCalendarPorts } from './ownHolidayCalendar';
import { rangeDays } from '@/features/attendance-v2/holidays/holidayCalendarContract';
const w={organizationId:'35010000-0000-4000-8000-000000000001',actorId:'35010000-0000-4000-8000-000000000002',
  sessionId:'35010000-0000-4000-8000-000000000003'};
const a={month:'2027-02',modeVersion:1,grantVersion:2};
const days=rangeDays({from:'2027-02-01',until:'2027-03-01'}).map(day=>({day,version:null,recordedAt:null,confirmedAt:null,row:null,adjustment:null}));
const reply={month:a.month,calendarStatus:'held',days};
const ports=()=>({permitted:vi.fn(()=>true),workspace:vi.fn(async():Promise<unknown>=>w),admission:vi.fn(async():Promise<unknown>=>a),
  read:vi.fn(async():Promise<unknown>=>reply)}) satisfies OwnHolidayCalendarPorts;
describe('own confirmed calendar',()=>{
  it('returns authorized month with missing days, never assumes workday',async()=>{
    const p=ports();const r=await readOwnHolidayCalendar(p,'2027-02');
    expect(r?.days).toEqual(days);expect(r?.days.every(d=>d.row===null)).toBe(true);
    expect(p.read).toHaveBeenCalledWith({organizationId:w.organizationId,periodStart:'2027-02-01',modeVersion:1,grantVersion:2});
  });
  it('only reads masked adjustment receipt, and incomplete calendar cannot say current',async()=>{
    const p=ports();
    const own={...days[0],version:7,recordedAt:'2027-01-01T00:00:00Z',confirmedAt:'2027-01-01T00:05:00Z',
      row:{day:days[0].day,basis:'rule_designation',statutoryHoliday:true,scheduledHoliday:false,publicHoliday:false,officeHoliday:false,specialPremiumDay:false},
      adjustment:{kind:'predesignated_substitute',role:'original',decidedAt:'2027-01-01T00:00:00Z'}};
    const masked={...reply,days:[own,...days.slice(1)]};p.read.mockResolvedValue(masked);
    expect((await readOwnHolidayCalendar(p,a.month))?.days[0].adjustment).toEqual(own.adjustment);
    p.read.mockResolvedValue({...masked,days:[{...own,adjustment:{...own.adjustment,replacementDay:'2027-03-01'}},...days.slice(1)]});
    expect(await readOwnHolidayCalendar(p,a.month)).toBeNull();
    p.read.mockResolvedValue({...masked,calendarStatus:'current'});
    expect(await readOwnHolidayCalendar(p,a.month)).toBeNull();
  });
  it('root own entry binds the exact admitted month without pulling actual days',async()=>{
    const p=ports();
    expect(await readOwnHolidayCalendarEntry(p)).toEqual({month:a.month,workspace:w});
    expect(p.read).not.toHaveBeenCalled();
    expect(await readOwnHolidayCalendarEntry(p,async()=>{p.admission.mockResolvedValue(null);})).toBeNull();
  });
  it('holds OFF, wrong month, missing dates, grant drift or session drift',async()=>{
    const p=ports();p.permitted.mockReturnValue(false);
    expect(await readOwnHolidayCalendar(p,a.month)).toBeNull();expect(p.read).not.toHaveBeenCalled();
    p.permitted.mockReturnValue(true);
    expect(await readOwnHolidayCalendar(p,'2027-03')).toBeNull();
    p.read.mockResolvedValueOnce({...reply,days:days.slice(1)});
    expect(await readOwnHolidayCalendar(p,a.month)).toBeNull();
    p.admission.mockResolvedValueOnce(a).mockResolvedValueOnce({...a,grantVersion:3});
    expect(await readOwnHolidayCalendar(p,a.month)).toBeNull();
    p.workspace.mockResolvedValueOnce(w).mockResolvedValueOnce({...w,sessionId:w.actorId});
    expect(await readOwnHolidayCalendar(p,a.month)).toBeNull();
  });
});
