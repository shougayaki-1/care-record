import {beforeEach,describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ThemeProvider} from '@/components/ui/mui';
import theme from '@/theme';
import PolicyList from './page';
import PolicyDetail from './[caseId]/page';
import ClaimList from '../ordinary-payroll-candidate/[caseId]/allocation-values/page';
import ClaimDetail from '../ordinary-payroll-candidate/[caseId]/allocation-values/[claimId]/page';
const f=vi.hoisted(()=>({policy:true,candidate:true,readPolicyInbox:vi.fn(),loadPolicy:vi.fn(),submitPolicy:vi.fn(),readClaims:vi.fn(),loadLineWithReturn:vi.fn(),notFound:vi.fn(()=>{throw Error('synthetic notFound');})}));
vi.mock('next/navigation',()=>({notFound:f.notFound}));
vi.mock('./allocationValuePorts',()=>({allocationValuePolicyEnabled:()=>f.policy,allocationValueCandidateEnabled:()=>f.candidate,allocationValueReader:f}));
const caseId='46000000-0000-4000-8000-000000000001',claimId='46000000-0000-4000-8000-000000000002';
const periodFrom='2026-09-01',periodUntil='2026-10-01';
const policy={caseId,stage:'propose',workerLabel:'合成職員',periodFrom,periodUntil,itemLabel:'合成距離',kind:'expense',unit:'distance',method:'per-unit',basisTreatment:'not-applicable',replacesPrior:false};
const card={claimId,workDate:'2026-09-15',itemLabel:'合成距離',kind:'expense',unit:'distance'};
const render=(element:React.ReactNode)=>renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);
describe('allocation policy and individual line real route entries (synthetic SSR)',()=>{
 beforeEach(()=>{f.policy=true;f.candidate=true;f.readPolicyInbox.mockReset();f.loadPolicy.mockReset();f.submitPolicy.mockReset();f.readClaims.mockReset();f.loadLineWithReturn.mockReset();});
 it('stops before params and reads while OFF',async()=>{
  f.policy=false;f.candidate=false;
  await expect(PolicyList({searchParams:Promise.resolve({})})).rejects.toThrow('synthetic notFound');
  await expect(PolicyDetail({params:Promise.resolve({caseId})})).rejects.toThrow('synthetic notFound');
  await expect(ClaimList({params:Promise.resolve({caseId}),searchParams:Promise.resolve({})})).rejects.toThrow('synthetic notFound');
  await expect(ClaimDetail({params:Promise.resolve({caseId,claimId})})).rejects.toThrow('synthetic notFound');
  expect(f.readPolicyInbox).not.toHaveBeenCalled();expect(f.loadPolicy).not.toHaveBeenCalled();expect(f.readClaims).not.toHaveBeenCalled();expect(f.loadLineWithReturn).not.toHaveBeenCalled();
 });
 it('shows a separate admitted original policy task and exact receipt input; no claim quantity',async()=>{
  f.readPolicyInbox.mockResolvedValue({tasks:[policy],nextCursor:null,deadline:Date.now()+60000});
  const list=render(await PolicyList({searchParams:Promise.resolve({})}));
  expect(list).toContain('/app/attendance-v2/admin/allocation-value-policy/'+caseId);expect(list).not.toContain('name="sourceReceipt"');
  f.loadPolicy.mockResolvedValue({view:{...policy,unitYen:'20.2500',canAct:true},pin:{server:true}});
  const detail=render(await PolicyDetail({params:Promise.resolve({caseId})}));
  expect(detail).toContain('20.2500');expect(detail).toContain('name="sourceReceipt"');expect(detail).not.toContain('name="operand"');
 });
 it('read-only individual candidate shows exact rational expense, no gross or formal action',async()=>{
  f.readClaims.mockResolvedValue({tasks:[card],periodFrom,periodUntil,nextCursor:null,deadline:Date.now()+60000});
  const listing=render(await ClaimList({params:Promise.resolve({caseId}),searchParams:Promise.resolve({})}));
  expect(listing).toContain('/allocation-values/'+claimId);expect(listing).not.toContain('<form');
  const line={...card,closeCaseId:caseId,periodFrom,periodUntil,formalPayroll:false,wholeMonthTotalReady:false};
  f.loadLineWithReturn.mockResolvedValue({view:{...line,status:'ready',method:'per-unit',operand:'10.2000',unitYen:'20.2500',
   basisTreatment:'not-applicable',amount:{numeratorYen:'4131',denominator:'20'}},returnAfter:null});
  const read=render(await ClaimDetail({params:Promise.resolve({caseId,claimId})}));
  expect(read).toContain(claimId);
  expect(read).toContain('4,131 ÷ 20 円');expect(read).toContain('10.2000');expect(read).not.toContain('<form');
  f.loadLineWithReturn.mockResolvedValue({view:{...line,status:'held',reason:'policy'},returnAfter:null});
  const held=render(await ClaimDetail({params:Promise.resolve({caseId,claimId})}));
  expect(held).toContain(claimId);
  expect(held).toContain('未算定を0円として扱いません');expect(held).not.toContain('4,131');expect(held).not.toContain('10.2000');
 });
 it('passes a validated page cursor to its detail and uses only the returned same-case hint',async()=>{
  const after='46000000-0000-4000-8000-000000000000';
  const line={...card,closeCaseId:caseId,periodFrom,periodUntil,formalPayroll:false,wholeMonthTotalReady:false,status:'held',reason:'policy'};
  f.readClaims.mockResolvedValue({tasks:[card],periodFrom,periodUntil,nextCursor:null,deadline:Date.now()+60000});
  const listing=render(await ClaimList({params:Promise.resolve({caseId}),searchParams:Promise.resolve({after})}));
  expect(f.readClaims).toHaveBeenCalledWith(caseId,after);
  expect(listing).toContain('/allocation-values/'+claimId+'?returnAfter='+after);
  f.loadLineWithReturn.mockResolvedValue({view:line,returnAfter:after});
  const detail=render(await ClaimDetail({params:Promise.resolve({caseId,claimId}),searchParams:Promise.resolve({returnAfter:after})}));
  expect(f.loadLineWithReturn).toHaveBeenCalledWith(caseId,claimId,after);
  expect(detail).toContain('/allocation-values?after='+after);
  f.loadLineWithReturn.mockResolvedValue({view:line,returnAfter:null});
  const stale=render(await ClaimDetail({params:Promise.resolve({caseId,claimId}),searchParams:Promise.resolve({returnAfter:after})}));
  expect(stale).not.toContain('?after=');
  expect(stale).toContain('/'+caseId+'/allocation-values"');
 });
});
