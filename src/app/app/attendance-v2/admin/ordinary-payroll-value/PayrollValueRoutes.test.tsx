import { beforeEach,describe,expect,it,vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import List from './page';
import Detail from './[caseId]/page';

const fake=vi.hoisted(()=>({enabled:true,readInbox:vi.fn(),load:vi.fn(),submit:vi.fn(),notFound:vi.fn(()=>{throw Error('synthetic notFound');})}));
vi.mock('next/navigation',()=>({notFound:fake.notFound}));
vi.mock('./payrollValuePorts',()=>({payrollValueEvidenceEnabled:()=>fake.enabled,payrollValueReader:fake}));
const caseId='c0000000-0000-4000-8000-000000000001';
const card={caseId,stage:'confirm',sourceKind:'external-confirmed',sourceFamily:'visit-included',workerLabel:'架空職員',from:'2026-07-01',until:'2026-08-01',replacesPrior:true,expiresAt:'2099-01-01T00:00:00Z'};
const view={...card,canAct:true,hourlyYen:1700,roundingMode:'none',items:[
  {label:'基礎時給',kind:'base-pay',method:'contract-hourly',amountYen:null,proposedBps:null,premiumCategory:null,creditCategory:null},
  {label:'深夜規程',kind:'statutory-premium',method:'category-rate',amountYen:null,proposedBps:0,premiumCategory:'night',creditCategory:null},
],statutoryRates:[
  {category:'ordinary-overtime',requiredBps:2500,proposedBps:null},{category:'night',requiredBps:2500,proposedBps:0},
]};
const render=(content:React.ReactNode)=>renderToStaticMarkup(<ThemeProvider theme={theme}>{content}</ThemeProvider>);

describe('monetary evidence Web entry points (synthetic SSR)',()=>{
  beforeEach(()=>{fake.enabled=true;fake.readInbox.mockReset();fake.load.mockReset();fake.submit.mockReset();});
  it('does not load credentials or protected case on disabled pages',async()=>{
    fake.enabled=false;
    await expect(List()).rejects.toThrow('synthetic notFound');
    await expect(Detail({params:Promise.resolve({get caseId():never{throw Error('parameter read');}})})).rejects.toThrow('synthetic notFound');
    expect(fake.readInbox).not.toHaveBeenCalled();expect(fake.load).not.toHaveBeenCalled();
  });
  it('ready assigned card lists the frozen period and no amount field or confirmation action',async()=>{
    fake.readInbox.mockResolvedValue({tasks:[card]});
    const html=render(await List());
    expect(html).toContain('href="/app/attendance-v2/admin/ordinary-payroll-value/'+caseId+'"');
    expect(html).toContain('別担当者による独立確認');
    expect(html).not.toContain('確認済み時給');
    expect(html).not.toContain('<form');expect(fake.load).not.toHaveBeenCalled();
  });
  it('external comparison and statutory no-setting vs 0% remain visibly distinct in the independent confirmation form',async()=>{
    fake.load.mockResolvedValue({view,pin:{privateRef:'synthetic opaque proof'}});
    const html=render(await Detail({params:Promise.resolve({caseId})}));
    expect(html).toContain('外部の正式な結果を採用・更新するものではありません');
    expect(html).toContain('なし（0%ではありません）');
    expect(html).toContain('設定上の割増率：0.00%');expect(html).toContain('対象：深夜');
    expect(html).toContain('本人確認して独立確認を記録');
    expect(html).not.toContain('synthetic opaque proof');expect(fake.submit).not.toHaveBeenCalled();
  });
  it('confirmed read-only grants render no password form, and a late flag change fails closed',async()=>{
    fake.load.mockResolvedValue({view:{...view,stage:'selected',expiresAt:null,canAct:false},pin:null});
    const html=render(await Detail({params:Promise.resolve({caseId})}));
    expect(html).toContain('金額の根拠を確認済み');expect(html).not.toContain('<form');
    fake.load.mockImplementationOnce(async()=>{fake.enabled=false;return {view,pin:null};});
    await expect(Detail({params:Promise.resolve({caseId})})).rejects.toThrow('synthetic notFound');
    expect(fake.submit).not.toHaveBeenCalled();
  });
  it('the reference policy remains visible on external contracts without applying it to external amounts',async()=>{
    fake.load.mockResolvedValue({view:{...view,roundingMode:'confirmed-final-yen-ceiling'},pin:{privateRef:'hidden'}});
    const html=render(await Detail({params:Promise.resolve({caseId})}));
    expect(html).toContain('内部算定の検証で不足額がない場合');
    expect(html).toContain('月の総支給額（経費を除く）の1円未満の端数を最後に1回だけ切り上げます');
    expect(html).toContain('外部算定額や実際の支払いには適用しません');
    expect(html).not.toContain('confirmed-final-yen-ceiling');
    expect(html).not.toContain('適用は保留');
    fake.load.mockResolvedValue({view:{...view,roundingMode:'documented-final-held'},pin:null});
    const held=render(await Detail({params:Promise.resolve({caseId})}));
    expect(held).toContain('丸めの適用は保留');
    expect(held).not.toContain('切り上げます');
  });
});
