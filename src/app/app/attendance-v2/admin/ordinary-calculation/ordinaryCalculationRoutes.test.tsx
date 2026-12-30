import {describe,expect,it,vi,beforeEach} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ThemeProvider} from '@/components/ui/mui';
import theme from '@/theme';
import ListPage from './page';
import CasePage from './[caseId]/page';

const f=vi.hoisted(()=>({allowed:true,list:vi.fn(),read:vi.fn(),notFound:vi.fn(()=>{throw Error('synthetic notFound');})}));
vi.mock('next/navigation',()=>({notFound:f.notFound}));
vi.mock('@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb',()=>({
  ordinaryCalculationEnabled:()=>f.allowed,listOrdinaryCalculationCases:f.list,readOrdinaryCalculationReceipt:f.read,readOrdinaryCalculationPage:f.read,
}));
const caseId='a0000000-0000-4000-8000-000000000001';
const periodStart='2027-01-01',periodEndExclusive='2027-02-01';
const held={status:'held',reason:'calendar',periodStart,periodEndExclusive};
const render=(element:React.ReactNode)=>renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);

describe('formal ordinary calculation provider-connected routes (synthetic SSR)',()=>{
 beforeEach(()=>{f.allowed=true;f.list.mockReset();f.read.mockReset();});
 it('OFF short circuits before data and request parameters',async()=>{
  f.allowed=false;
  await expect(ListPage()).rejects.toThrow('synthetic notFound');
  await expect(CasePage({params:Promise.resolve({get caseId():never{throw Error('id read');}})})).rejects.toThrow('synthetic notFound');
  expect(f.list).not.toHaveBeenCalled();expect(f.read).not.toHaveBeenCalled();
 });
 it('invalid id and unavailable provider response fail closed',async()=>{
  await expect(CasePage({params:Promise.resolve({caseId:'not-a-case'})})).rejects.toThrow('synthetic notFound');
  expect(f.read).not.toHaveBeenCalled();
  f.list.mockResolvedValue(null);f.read.mockResolvedValue(null);
  await expect(ListPage()).rejects.toThrow('synthetic notFound');
  await expect(CasePage({params:Promise.resolve({caseId})})).rejects.toThrow('synthetic notFound');
  expect(f.read).toHaveBeenCalledWith(caseId);
 });
 it('authorized current list opens only the supplied case id',async()=>{
  f.list.mockResolvedValue([{caseId,workerLabel:'合成職員',periodStart,periodEndExclusive}]);
  const html=render(await ListPage());
  expect(html).toContain('/app/attendance-v2/admin/ordinary-calculation/'+caseId);
  expect(html).not.toContain('仮時給');
  expect(html).not.toContain('<form');
 });
 it('authorized held case can recheck without a numeric fallback or write form',async()=>{
  f.read.mockResolvedValue({view:held,workspace:'scope',deadline:Date.now()+60000});
  const html=render(await CasePage({params:Promise.resolve({caseId})}));
  expect(html).toContain('算定を保留しています');
  expect(html).toContain('人間が確定した個人休日暦');
  expect(html).toContain('候補を再照合');
  expect(html).not.toContain('data-measure=');expect(html).not.toContain('<form');
 });
 it('late flag change cannot expose provider result',async()=>{
  f.list.mockImplementationOnce(async()=>{f.allowed=false;return [{caseId,workerLabel:'合成職員',periodStart,periodEndExclusive}];});
  await expect(ListPage()).rejects.toThrow('synthetic notFound');
  f.allowed=true;f.read.mockImplementationOnce(async()=>{f.allowed=false;return held;});
  await expect(CasePage({params:Promise.resolve({caseId})})).rejects.toThrow('synthetic notFound');
 });
});

it.each([['read-failed','情報の取得に失敗'], ['contradictory','内容が一致していません'], ['stale','版が一致していません']])(
 'shows only the admitted period and issue %s with no candidate action', async (issue, text) => {
  f.allowed=true;
  f.read.mockResolvedValue({issue,periodStart,periodEndExclusive});
  const html=render(await CasePage({params:Promise.resolve({caseId})}));
  expect(html).toContain(text);
  expect(html).toContain(periodStart);
  expect(html).not.toContain(caseId);
  expect(html).not.toContain('data-measure=');
  expect(html).not.toContain('候補を再照合');
  expect(html).not.toContain('<form');
 });
