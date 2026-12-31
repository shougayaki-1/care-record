import {describe,expect,it,vi,beforeEach} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ThemeProvider} from '@/components/ui/mui';
import theme from '@/theme';
import Page from './page';
import CasePage from './[caseId]/page';
import type {OrdinaryRuleTask} from './ordinaryRuleWeb';

const f=vi.hoisted(()=>({allowed:true,list:vi.fn(),load:vi.fn(),notFound:vi.fn(()=>{throw Error('synthetic notFound');})}));
vi.mock('next/navigation',()=>({notFound:f.notFound}));
vi.mock('./ordinaryRulePorts',()=>({ordinaryRuleEnabled:()=>f.allowed,ordinaryRuleReader:{list:f.list,load:f.load}}));
const caseId='a0000000-0000-4000-8000-000000000001';
const task:OrdinaryRuleTask={
 id:caseId,stage:'confirm',workerLabel:'合成職員',officeLabel:'合成事業所',from:'2027-01-01',until:'2027-02-01',
 expiresAt:'2099-01-01T00:00:00Z',canReauthenticateWithPassword:true,
 summary:{regime:'ordinary',weekStartsOn:0,dailyLimitSeconds:28800,weeklyLimitSeconds:144000,
  nightWindow:{startSecond:79200,endSecond:18000},monthlyOvertimePeriod:{startDay:1},crossWeekAllocation:'unresolved',payrollBoundaryAllocation:'unresolved'},
};
function html(element:React.ReactNode){return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);}
describe('ordinary rule routes (synthetic SSR)',()=>{
 beforeEach(()=>{f.allowed=true;f.list.mockReset();f.load.mockReset();});
 it('OFF short circuits before data or URL params',async()=>{
  f.allowed=false;
  const unread=Promise.resolve({get after():never{throw Error('cursor accessed');}});
  await expect(Page({searchParams:unread})).rejects.toThrow('synthetic notFound');
  await expect(CasePage({params:Promise.resolve({get caseId():never{throw Error('id accessed');}})})).rejects.toThrow('synthetic notFound');
  expect(f.list).not.toHaveBeenCalled();expect(f.load).not.toHaveBeenCalled();
 });
 it('actual admitted synthetic list displays next page and existing direct path',async()=>{
  f.list.mockResolvedValue({tasks:[task],next:caseId});
  const rendered=html(await Page({searchParams:Promise.resolve({})}));
  expect(rendered).toContain('/app/attendance-v2/admin/rules/ordinary/'+caseId);
  expect(rendered).toContain('/app/attendance-v2/admin/rules/ordinary?after='+caseId);
  expect(rendered).toContain('合成職員');expect(rendered).toContain('勤怠・給与に戻る');
 });
 it('case renders protected summary values, explicit pending dependencies, no evidence identifiers or write when password unavailable',async()=>{
  f.load.mockResolvedValue({view:{...task,canReauthenticateWithPassword:false},pin:{reviewId:'private-review-proof'}});
  const rendered=html(await CasePage({params:Promise.resolve({caseId})}));
  for(const s of ['8時間','40時間','22:00','05:00','未確定','給与額の確定','現在は操作できません'])expect(rendered).toContain(s);
  expect(rendered).not.toContain('private-review-proof');expect(rendered).not.toContain('name="password"');
 });
 it('failed or invalid cursor is not a disclosure and mid-read OFF holds',async()=>{
  await expect(Page({searchParams:Promise.resolve({after:'invalid'})})).rejects.toThrow('synthetic notFound');
  expect(f.list).not.toHaveBeenCalled();
  f.list.mockImplementationOnce(async()=>{f.allowed=false;return {tasks:[task],next:null};});
  await expect(Page({searchParams:Promise.resolve({})})).rejects.toThrow('synthetic notFound');
 });
});
