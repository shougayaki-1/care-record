import { beforeEach,describe,expect,it,vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import ListPage from './page';
import CasePage from './[caseId]/page';

const f=vi.hoisted(()=>({enabled:true,variableEnabled:false,variable:vi.fn(),list:vi.fn(),read:vi.fn(),notFound:vi.fn(()=>{throw Error('synthetic notFound');})}));
const redirect=vi.hoisted(()=>vi.fn(()=>{throw Error('first page');}));
vi.mock('next/navigation',()=>({notFound:f.notFound,redirect}));
const verification=vi.hoisted(()=>({enabled:false,read:vi.fn()}));
const external=vi.hoisted(()=>({read:vi.fn(async()=>null as unknown)}));
const multirate=vi.hoisted(()=>({enabled:false,probe:vi.fn(async()=>null as unknown)}));
vi.mock('@/features/attendance-v2/multirate/multirateWeb',()=>({
  multirateEnabled:()=>multirate.enabled,multirate:{probe:multirate.probe},
  multirateDeadlineLive:(deadline:number)=>deadline>Date.now(),
}));
vi.mock('./externalPayrollVerificationPorts',()=>({externalPayrollVerification:{read:external.read}}));
vi.mock('./payrollVerificationPorts',()=>({
  payrollSourceVerificationEnabled:()=>verification.enabled,payrollSourceVerification:{read:verification.read},
}));
vi.mock('@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb',()=>({
  ordinaryPayrollCandidateEnabled:()=>f.enabled,readOrdinaryPayrollCandidatePage:f.list,readOrdinaryPayrollCandidateReceipt:f.read,
}));
vi.mock('../allocation-value-policy/allocationValuePorts',()=>({allocationValueCandidateEnabled:()=>f.variableEnabled,allocationValueReader:{readClaims:f.variable}}));
const caseId='a0000000-0000-4000-8000-000000000001';
const periodStart='2027-01-01',periodEndExclusive='2027-02-01';
const card={caseId,workerLabel:'合成職員',periodStart,periodEndExclusive};
const held={status:'held',reason:'master',periodStart,periodEndExclusive};
const receipt=()=>({view:held,workspace:'synthetic-actor-and-session-A',deadline:Date.now()+60000});
const render=(element:React.ReactNode)=>renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);
const href='/app/attendance-v2/admin/ordinary-payroll-candidate/'+caseId;
const firstPage=()=>ListPage({searchParams:Promise.resolve({})});

describe('ordinary payroll candidate read-only entry points (synthetic SSR)',()=>{
  beforeEach(()=>{
    f.enabled=true;f.variableEnabled=false;f.variable.mockReset();f.list.mockReset();f.read.mockReset();
    verification.enabled=false;verification.read.mockReset();external.read.mockReset();external.read.mockResolvedValue(null);
    multirate.enabled=false;multirate.probe.mockReset();multirate.probe.mockResolvedValue(null);
  });
  it('stops before parameters or read when the switch is OFF',async()=>{
    f.enabled=false;
    await expect(firstPage()).rejects.toThrow('synthetic notFound');
    await expect(CasePage({params:Promise.resolve({get caseId():never{throw Error('parameter read');}})})).rejects.toThrow('synthetic notFound');
    expect(f.list).not.toHaveBeenCalled();expect(f.read).not.toHaveBeenCalled();
    expect(verification.read).not.toHaveBeenCalled();
  });
  it('rejects a noncanonical URL parameter and denies unadmitted listings and direct case requests',async()=>{
    for(const invalidId of ['invalid',caseId.toUpperCase(),caseId+'/download']){
      await expect(CasePage({params:Promise.resolve({caseId:invalidId})})).rejects.toThrow('synthetic notFound');
    }
    expect(f.read).not.toHaveBeenCalled();
    f.list.mockResolvedValue(null);f.read.mockResolvedValue(null);
    await expect(firstPage()).rejects.toThrow('synthetic notFound');
    await expect(CasePage({params:Promise.resolve({caseId})})).rejects.toThrow('synthetic notFound');
    expect(f.read).toHaveBeenCalledWith(caseId);
  });
  it('links admitted cases without doing a monetary read or offering an action',async()=>{
    f.list.mockResolvedValue({cases:[card],nextCaseId:null,previousCaseId:null});
    const html=render(await firstPage());
    expect(f.list).toHaveBeenCalledWith({direction:'first'});
    expect(html).toContain('href="'+href+'"');
    expect(html).toContain('合成職員');
    expect(html).not.toContain('<form');
    expect(f.read).not.toHaveBeenCalled();
  });
  it('uses only admitted page edges, falls back to the first request when an anchor expires and never follows a supplied URL',async()=>{
    const laterId='a0000000-0000-4000-8000-000000000002';
    const lastId='a0000000-0000-4000-8000-000000000003';
    const path='/app/attendance-v2/admin/ordinary-payroll-candidate';
    f.list.mockResolvedValue({cases:[{...card,caseId:laterId},{...card,caseId:lastId}],previousCaseId:laterId,nextCaseId:lastId});
    const html=render(await ListPage({searchParams:Promise.resolve({after:caseId})}));
    expect(f.list).toHaveBeenCalledWith({direction:'after',anchorCaseId:caseId});
    expect(html).toContain('href="'+path+'?before='+laterId+'"');
    expect(html).toContain('href="'+path+'?after='+lastId+'"');
    expect(html).toContain('担当一覧の先頭へ戻る');
    expect(html).not.toContain(caseId);
    f.list.mockResolvedValue(null);
    await expect(ListPage({searchParams:Promise.resolve({before:laterId})})).rejects.toThrow('first page');
    expect(f.list).toHaveBeenLastCalledWith({direction:'before',anchorCaseId:laterId});
    expect(redirect).toHaveBeenCalledWith(path);
    for(const input of [{after:'https://example.invalid'},{before:caseId.toUpperCase()},{after:[caseId]},{after:caseId,before:lastId}]){
      await expect(ListPage({searchParams:Promise.resolve(input)})).rejects.toThrow('synthetic notFound');
    }
    expect(f.list).toHaveBeenCalledTimes(2);
    expect(f.read).not.toHaveBeenCalled();
  });
  it('shows the held detail reason without synthetic zero or mutation',async()=>{
    f.read.mockResolvedValue(receipt());
    const html=render(await CasePage({params:Promise.resolve({caseId})}));
    expect(html).toContain('支給額算定を保留しています');
    expect(html).toContain('確認済み支給項目マスターが確定していません');
    expect(html).not.toContain('0 円');
    expect(html).not.toContain('<form');
    expect(verification.read).not.toHaveBeenCalled();
  });
  it('shows multirate navigation only for a fresh same-workspace protected probe',async()=>{
    const found=receipt();f.read.mockResolvedValue(found);
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).not.toContain(href+'/multirate');
    expect(multirate.probe).not.toHaveBeenCalled();
    multirate.enabled=true;
    multirate.probe.mockResolvedValue({workspace:found.workspace,deadline:found.deadline});
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).toContain(href+'/multirate');
    expect(multirate.probe).toHaveBeenCalledWith(caseId);
    for(const result of [{workspace:'other',deadline:found.deadline},{workspace:found.workspace,deadline:Date.now()-1},null]){
      multirate.probe.mockResolvedValue(result);
      expect(render(await CasePage({params:Promise.resolve({caseId})}))).not.toContain(href+'/multirate');
    }
    multirate.probe.mockResolvedValue({workspace:found.workspace,deadline:found.deadline});
    f.read.mockImplementationOnce(async()=>{multirate.enabled=false;return found;});
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).not.toContain(href+'/multirate');
  });
  it('keeps the external result section distinct from internal verification and denies mismatched workspace',async()=>{
    verification.enabled=true;
    const zero={numeratorYen:'0',denominator:'1'};
    const gross={numeratorYen:'17800',denominator:'1'};
    const found={...receipt(),view:{status:'internal-comparison',periodStart,periodEndExclusive,sourceKind:'external-confirmed',
      sourceFamily:'legacy-manual',hourlyYen:'1600',workedSeconds:36000,base:gross,statutory:[],overtimeNightSeconds:0,
      holidayNightSeconds:0,discretionary:[],expenses:[],totalStatutoryRequired:zero,totalShortfall:zero,
      totalProposedStatutory:zero,selectedAllowanceTotal:zero,proposedGross:gross,expenseTotal:zero,
      formalPayroll:false,reviewState:'internal-comparison-only'}};
    f.read.mockResolvedValue(found);
    const admitted={view:{stage:'review',progress:'pending',workedSeconds:36000,grossYen:17800,canReauthenticateWithPassword:true},
      pin:{workspace:found.workspace,deadline:found.deadline}};
    external.read.mockResolvedValue(admitted);
    const html=render(await CasePage({params:Promise.resolve({caseId})}));
    expect(html).toContain('確認済み外部算定結果の検証');
    expect(html).not.toContain('内部算定の検証手続き');
    expect(verification.read).not.toHaveBeenCalled();
    external.read.mockResolvedValue({...admitted,pin:{...admitted.pin,workspace:'other'}});
    await expect(CasePage({params:Promise.resolve({caseId})})).rejects.toThrow('synthetic notFound');
  });
  it('offers only the assigned step, keeping the native pin server-side and separately gating every read',async()=>{
    const zero={numeratorYen:'0',denominator:'1'};
    const gross={numeratorYen:'12800',denominator:'1'};
    const current={
      ...receipt(),pin:{digest:'synthetic-internal-pin'},view:{
        status:'candidate',periodStart,periodEndExclusive,sourceKind:'internal',sourceFamily:'legacy-manual',
        hourlyYen:'1600',workedSeconds:28800,base:gross,statutory:[],overtimeNightSeconds:0,holidayNightSeconds:0,
        discretionary:[],expenses:[],totalStatutoryRequired:zero,totalShortfall:zero,totalProposedStatutory:zero,
        selectedAllowanceTotal:zero,proposedGross:gross,expenseTotal:zero,formalPayroll:false,
        reviewState:'no-shortfall-in-supported-scope',
      },
      action:{stage:'review',kind:'adjustment',progress:'pending',sealVersion:2,canReauthenticateWithPassword:true,
        correction:{changedDay:periodStart,secondsDifference:-3600,yenDifference:-1600}},
    };
    verification.enabled=true;verification.read.mockResolvedValue(current);
    f.list.mockResolvedValue({cases:[card,{...card,caseId:'a0000000-0000-4000-8000-000000000002',workerLabel:'別の合成職員'}],
      previousCaseId:null,nextCaseId:null});
    const list=render(await firstPage());
    const references=list.match(/対象の照合番号 [A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}/gu)??[];
    expect(new Set(references).size).toBe(2);
    const html=render(await CasePage({params:Promise.resolve({caseId})}));
    expect(html.split(references[0]!)).toHaveLength(3);
    expect(html).not.toContain(references[1]);
    expect(html).not.toContain(caseId);
    expect(html).not.toContain(card.workerLabel);
    expect(html).toContain('算定根拠を確認する');
    expect(html).toContain('訂正前後の差額だけを出力');
    expect(html).toContain('直前の確定明細を基準');
    expect(html).toContain('過去の差額は加算しません');
    expect(html).toContain('当月の勤怠締めで訂正した日 2027-01-01。');
    expect(html).toContain('前後の月の確認済み実働も照合します');
    expect(html).toContain('-1,600');
    expect(html).toContain('type="password"');
    for(const hidden of ['synthetic-internal-pin',current.workspace,'検証用CSVを発行する','発行済みの検証用CSVを取得する'])
      expect(html).not.toContain(hidden);
    expect(f.read).not.toHaveBeenCalled();
    verification.read.mockResolvedValueOnce({...current,action:{...current.action,
      correction:{changedDays:[periodStart,'2027-01-16','2027-01-31'],secondsDifference:0,yenDifference:400}}});
    const multi=render(await CasePage({params:Promise.resolve({caseId})}));
    expect(multi).toContain('当月の勤怠締めで訂正した日（全3日） 2027-01-01、2027-01-16、2027-01-31。月全体で前回から実働 0 秒');
    expect(multi).toContain('支給額 +400 円');
    expect(multi).toContain('前後の月の確認済み実働も照合します');
    expect(multi.indexOf('前後の月の確認済み実働')).toBeLessThan(multi.indexOf('type="password"'));
    expect(multi).not.toContain('synthetic-internal-pin');
    verification.read.mockResolvedValueOnce({...current,action:{...current.action,stage:'retrieve',
      canReauthenticateWithPassword:false,correction:null}});
    const download=render(await CasePage({params:Promise.resolve({caseId})}));
    expect(download).toContain('発行済みの検証用CSVを取得する');
    expect(download).not.toContain('当月の勤怠締めで訂正した日');
    expect(download).not.toContain('type="password"');
    verification.read.mockResolvedValueOnce(null);f.read.mockResolvedValue(receipt());
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).not.toContain('<form');
    verification.read.mockImplementationOnce(async()=>{verification.enabled=false;return current;});
    await expect(CasePage({params:Promise.resolve({caseId})})).rejects.toThrow('synthetic notFound');
  });
  it('adds only the separately authorized variable-line route, even on a fixed-value HOLD',async()=>{
    f.read.mockResolvedValue(receipt());
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).not.toContain(href+'/allocation-values');
    expect(f.variable).not.toHaveBeenCalled();
    f.variableEnabled=true;f.variable.mockResolvedValue({tasks:[{claimId:caseId}],workspace:receipt().workspace,deadline:Date.now()+60000});
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).toContain(href+'/allocation-values');
    f.variable.mockResolvedValue({tasks:[{claimId:caseId}],workspace:receipt().workspace,deadline:Date.now()-1});
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).not.toContain(href+'/allocation-values');
    f.variable.mockResolvedValue(null);
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).not.toContain(href+'/allocation-values');
  });
  it('does not reveal variable availability from another actor, session, or unknown proof',async()=>{
    f.variableEnabled=true;f.read.mockResolvedValue(receipt());
    for(const workspace of ['synthetic-actor-B', 'synthetic-session-B', undefined]){
      f.variable.mockResolvedValue({tasks:[{claimId:caseId}],workspace,deadline:Date.now()+60000});
      const html=render(await CasePage({params:Promise.resolve({caseId})}));
      expect(html).toContain('支給額算定を保留しています');
      expect(html).not.toContain(href+'/allocation-values');
      expect(html).not.toContain(receipt().workspace);
    }
    f.variable.mockResolvedValue({tasks:[{claimId:caseId}],workspace:receipt().workspace,deadline:Date.now()+60000});
    f.read.mockImplementationOnce(async()=>{f.variableEnabled=false;return receipt();});
    expect(render(await CasePage({params:Promise.resolve({caseId})}))).not.toContain(href+'/allocation-values');
  });
  it('drops both case and list when the switch changes during the protected read',async()=>{
    f.list.mockImplementationOnce(async()=>{f.enabled=false;return [card];});
    await expect(firstPage()).rejects.toThrow('synthetic notFound');
    f.enabled=true;
    f.read.mockImplementationOnce(async()=>{f.enabled=false;return receipt();});
    await expect(CasePage({params:Promise.resolve({caseId})})).rejects.toThrow('synthetic notFound');
  });
});
