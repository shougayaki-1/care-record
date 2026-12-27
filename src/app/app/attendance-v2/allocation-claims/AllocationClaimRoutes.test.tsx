import { beforeEach,describe,expect,it,vi } from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ThemeProvider} from '@/components/ui/mui';
import theme from '@/theme';
import ListPage from './page';
import DetailPage from './[caseId]/page';
const fake=vi.hoisted(()=>({enabled:true,readInbox:vi.fn(),load:vi.fn(),submit:vi.fn(),notFound:vi.fn(()=>{throw Error('synthetic notFound');})}));
vi.mock('next/navigation',()=>({notFound:fake.notFound}));
vi.mock('./allocationClaimPorts',()=>({allocationClaimEnabled:()=>fake.enabled,allocationClaimReader:fake}));
const id='a0000000-0000-4000-8000-000000000001';
const card={caseId:id,stage:'submit',workerLabel:'合成職員',workDate:'2026-06-20',periodFrom:'2026-06-01',periodUntil:'2026-07-01',
 itemLabel:'合成距離',kind:'expense',unit:'distance',replacesPrior:false,expiresAt:'9999-01-01T00:00:00Z'};
const render=(el:React.ReactNode)=>renderToStaticMarkup(<ThemeProvider theme={theme}>{el}</ThemeProvider>);
describe('real allocation claim route entries (injected source)',()=>{
 beforeEach(()=>{fake.enabled=true;fake.readInbox.mockReset();fake.load.mockReset();fake.submit.mockReset();});
 it('no probes or parameter access while off',async()=>{
  fake.enabled=false;
  await expect(ListPage({searchParams:Promise.resolve({get after():never{throw Error('parameter');}})})).rejects.toThrow('synthetic notFound');
  await expect(DetailPage({params:Promise.resolve({get caseId():never{throw Error('parameter');}})})).rejects.toThrow('synthetic notFound');
  expect(fake.readInbox).not.toHaveBeenCalled();expect(fake.load).not.toHaveBeenCalled();
 });
 it('list uses only admitted cards and continuation, never displays operands',async()=>{
  fake.readInbox.mockResolvedValue({tasks:[card],nextCursor:id});
  const content=render(await ListPage({searchParams:Promise.resolve({})}));
  expect(content).toContain('href="/app/attendance-v2/allocation-claims/'+id+'"');
  expect(content).toContain('href="/app/attendance-v2/allocation-claims?after='+id+'"');
  expect(content).toContain('受付照合番号');expect(content).not.toContain('<form');expect(content).not.toContain('提出した');
 });
 it('only admitted active subject/independent reviewer gets the corresponding form',async()=>{
  fake.load.mockResolvedValue({view:{...card,operand:null,canAct:true},pin:{onlyServer:true}});
  const first=render(await DetailPage({params:Promise.resolve({caseId:id})}));
  expect(first).toContain('name="operand"');expect(first).toContain('name="sourceReceipt"');expect(first).toContain('本人確認して提出');expect(first).not.toContain('name="decision"');
  fake.load.mockResolvedValue({view:{...card,stage:'confirm',operand:'0.0100',canAct:true},pin:{onlyServer:true}});
  const second=render(await DetailPage({params:Promise.resolve({caseId:id})}));
  expect(second).toContain('0.0100 km');expect(second).toContain('返戻できます');expect(second).toContain('name="decision"');expect(second).not.toContain('name="operand"');
  fake.load.mockResolvedValue({view:{...card,stage:'confirmed',operand:'0',canAct:false},pin:null});
  const third=render(await DetailPage({params:Promise.resolve({caseId:id})}));
  expect(third).toContain('0 km');expect(third).not.toContain('<form');expect(third).toContain('支払の確定ではありません');
 });
 it('denied or changed feature during native read does not disclose the detail',async()=>{
  fake.load.mockResolvedValue(null);await expect(DetailPage({params:Promise.resolve({caseId:id})})).rejects.toThrow('synthetic notFound');
  fake.readInbox.mockImplementation(async()=>{fake.enabled=false;return {tasks:[card],nextCursor:null};});
  await expect(ListPage({searchParams:Promise.resolve({})})).rejects.toThrow('synthetic notFound');
 });
});

it('links a later page to its detail and uses only the reader-admitted cursor on return',async()=>{
 fake.enabled=true;
 const after='90000000-0000-4000-8000-000000000001';
 const path='/app/attendance-v2/allocation-claims';
 const searchParams=Promise.resolve({after});
 fake.readInbox.mockResolvedValue({tasks:[card],nextCursor:null});
 expect(render(await ListPage({searchParams}))).toContain('href="'+path+'/'+id+'?after='+after+'"');
 const detail={view:{...card,operand:null,canAct:true},pin:{onlyServer:true}};
 fake.load.mockResolvedValueOnce({...detail,returnAfter:after}).mockResolvedValueOnce(detail);
 const open=()=>DetailPage({params:Promise.resolve({caseId:id}),searchParams});
 const html=render(await open());
 expect(fake.load).toHaveBeenLastCalledWith(id,after);
 expect(html).toContain('href="'+path+'?after='+after+'"');
 expect(html).toContain('href="'+path+'"');
 expect(html).not.toContain('onlyServer');
 expect(render(await open())).not.toContain(after);
});

it.each(['confirmed','returned'] as const)('rechecks only the same workspace inbox after %s and preserves the recorded outcome',async status=>{
 fake.enabled=true;
 fake.submit.mockReset().mockResolvedValue({status});
 fake.readInbox.mockReset()
  .mockResolvedValueOnce({workspace:'same',tasks:[card]})
  .mockResolvedValueOnce(null)
  .mockResolvedValueOnce({workspace:'changed',tasks:[card]})
  .mockRejectedValueOnce(Error('unavailable'));
 fake.load.mockResolvedValue({view:{...card,stage:'confirm',operand:'1',canAct:true},pin:{workspace:'same'},
  returnAfter:'90000000-0000-4000-8000-000000000001'});
 for(const inboxAvailable of [true,false,false,false]){
  const page=await DetailPage({params:Promise.resolve({caseId:id})});
  expect(await page.props.action(new FormData())).toEqual({status,inboxAvailable});
  expect(fake.readInbox).toHaveBeenLastCalledWith(null,undefined,'same');
 }
 expect(fake.submit).toHaveBeenCalledTimes(4);
 expect(fake.readInbox).toHaveBeenCalledTimes(4);
});
