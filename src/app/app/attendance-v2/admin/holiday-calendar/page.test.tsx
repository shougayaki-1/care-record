import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import HolidayCalendarPage from './page';

const m=vi.hoisted(()=>({permitted:vi.fn(()=>true),read:vi.fn()}));
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('notFound');}}));
vi.mock('./holidayCalendarWorkbenchPorts',()=>({holidayCalendarPorts:{permitted:m.permitted}}));
vi.mock('./holidayCalendarWorkbench',()=>({HOLIDAY_CALENDAR_WORKBENCH:'/app/attendance-v2/admin/holiday-calendar',
  readHolidayCalendarWorkbench:m.read,sendHolidayCalendarAction:vi.fn()}));
const range={from:'2027-01-31',until:'2027-02-02'};
const current=[{day:range.from,version:null,recordedAt:null,confirmedAt:null,row:null,adjustment:null}];
describe('calendar page user entry',()=>{
  it('denies OFF and unauthorized page',async()=>{
    m.permitted.mockReturnValueOnce(false);
    await expect(HolidayCalendarPage({})).rejects.toThrow('notFound');
    expect(m.read).not.toHaveBeenCalled();
    m.read.mockResolvedValueOnce(null);
    await expect(HolidayCalendarPage({})).rejects.toThrow('notFound');
  });
  it('actual entry renders range, unknown state and authorized proposal button only',async()=>{
    m.read.mockResolvedValueOnce({range,entries:[{view:{action:'propose',workerLabel:'合成職員',officeLabel:'合成事業所',
      ruleStatus:'resolved',ruleVersion:1,calendarStatus:'held',scheduleStatus:'held',scheduleVersions:[],current},pin:{range,cardPin:'do-not-render',workspacePin:'do-not-render'}}]});
    const html=renderToStaticMarkup(await HolidayCalendarPage({searchParams:Promise.resolve(range)}));
    expect(html).toContain('個人別休日暦の提案・確定');
    expect(html).toContain('月次一括で休日暦を作成・確認');
    expect(html).toContain('name="month"');
    expect(html).toContain('終了日（含まない）');
    expect(html).toContain('候補を作成');
    expect(html).toContain('未確定（非法定休日とはみなしません）');
    expect(html).not.toContain('do-not-render');
  });
  it('held rule leaves canonical write disabled and visible reason',async()=>{
    m.read.mockResolvedValueOnce({range,entries:[{view:{action:'none',workerLabel:'合成職員',officeLabel:'合成事業所',
      ruleStatus:'held',ruleVersion:null,calendarStatus:'held',scheduleStatus:'held',scheduleVersions:[],current},pin:null}]});
    const html=renderToStaticMarkup(await HolidayCalendarPage({}));
    expect(html).toContain('勤務規則が揃っていない');
    expect(html).not.toContain('候補を作成');
  });
  it('monthly selector calls the same authorized native range, without interpreting invalid input',async()=>{
    m.read.mockClear();
    m.read.mockResolvedValueOnce(null);
    await expect(HolidayCalendarPage({searchParams:Promise.resolve({month:'2028-02'})})).rejects.toThrow('notFound');
    expect(m.read).toHaveBeenCalledWith(expect.anything(),{from:'2028-02-01',until:'2028-03-01'});
    m.read.mockClear();
    await expect(HolidayCalendarPage({searchParams:Promise.resolve({month:['2028-02','2028-03']})})).rejects.toThrow('notFound');
    await expect(HolidayCalendarPage({searchParams:Promise.resolve({month:'2028-02',from:'2028-02-01'})})).rejects.toThrow('notFound');
    expect(m.read).not.toHaveBeenCalled();
  });
});
