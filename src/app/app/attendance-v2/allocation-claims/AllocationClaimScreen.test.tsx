// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ThemeProvider} from '@/components/ui/mui';
import theme from '@/theme';
import {AllocationClaimScreen} from './AllocationClaimScreen';
import type {AllocationClaimView} from './allocationClaimWeb';
const id='a0000000-0000-4000-8000-000000000001';
const view:AllocationClaimView={caseId:id,stage:'submit',workerLabel:'合成職員',workDate:'2026-06-20',periodFrom:'2026-06-01',
 periodUntil:'2026-07-01',itemLabel:'合成距離',kind:'expense',unit:'distance',replacesPrior:false,operand:null,canAct:true};

afterEach(cleanup);
describe('allocation claim receipt interaction (injected action, not live browser/native)',()=>{
 for(const status of ['submitted','unknown'] as const)it('does not render the stale source as current after '+status,async()=>{
  const act=vi.fn(async()=>({status}));
  render(<ThemeProvider theme={theme}><AllocationClaimScreen view={view} action={act}/></ThemeProvider>);
  expect(screen.getByText(id)).toBeTruthy();
  expect(screen.getByText(/本人提出待ち/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/確認する距離（km）/),{target:{value:'10.2000'}});
  fireEvent.change(screen.getByLabelText(/保護原本に付された受付照合番号/),{target:{value:id}});
  fireEvent.change(screen.getByLabelText(/現在のパスワード/),{target:{value:'synthetic-password'}});
  fireEvent.click(screen.getByRole('button',{name:'本人確認して提出'}));
  await waitFor(()=>expect(act).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(screen.queryByText(/本人提出待ち/)).toBeNull());
  expect(screen.queryByText(/未提出の数量/)).toBeNull();
  expect(screen.queryByRole('button',{name:'本人確認して提出'})).toBeNull();
  const read=screen.getByRole('link',{name:'同じ受付の最新状態を読み戻す'});
  expect(read.getAttribute('href')).toBe('/app/attendance-v2/allocation-claims/'+id);
  expect(act.mock.calls.length).toBe(1);
 });
});

describe('提出前の原精度と受付番号の確認',()=>{
 for(const [unit,bad,good,display] of [
  ['distance','10.1234567','10.123400','10.123400 km'],
  ['actual-cost','100000000.000001','100000000.000000','100000000.000000 円'],
  ['visit','2','0','0 件'],
 ] as const)it(unit+' の誤入力は送信せず、修正した原精度の値だけを提出する',async()=>{
  const act=vi.fn<(form:FormData)=>Promise<{status:'submitted'}>>().mockResolvedValue({status:'submitted'});
  render(<ThemeProvider theme={theme}><AllocationClaimScreen view={{...view,unit,kind:unit==='visit'?'allowance':'expense'}} action={act}/></ThemeProvider>);
  const field=screen.getByLabelText(/確認する距離|申告した実費|訪問の対象件数/) as HTMLInputElement;
  const receipt=screen.getByLabelText(/保護原本に付された受付照合番号/) as HTMLInputElement;
  const submit=screen.getByRole('button',{name:'本人確認して提出'}) as HTMLButtonElement;
  fireEvent.change(receipt,{target:{value:id}});
  fireEvent.change(screen.getByLabelText(/現在のパスワード/),{target:{value:'synthetic-password'}});
  fireEvent.change(field,{target:{value:bad}});
  expect(submit.disabled).toBe(true);
  fireEvent.submit(field.form!);
  expect(field.value).toBe(bad);
  expect(receipt.value).toBe(id);
  expect(screen.queryByText(/提出前の確認/)).toBeNull();
  fireEvent.change(field,{target:{value:good}});
  expect(screen.getByText('提出前の確認：2026-06-20（日本時間）／'+display+'（原精度）')).toBeTruthy();
  fireEvent.change(receipt,{target:{value:id+'x'}});
  expect(submit.disabled).toBe(true);
  fireEvent.submit(field.form!);
  expect(act).not.toHaveBeenCalled();
  expect(field.value).toBe(good);
  fireEvent.change(receipt,{target:{value:id}});
  fireEvent.click(submit);
  await waitFor(()=>expect(act).toHaveBeenCalledTimes(1));
  expect(act.mock.calls[0][0].get('operand')).toBe(good);
 });
 it('照合番号が違えば確認を止め、番号なしの返戻を許す',async()=>{
  const act=vi.fn<(form:FormData)=>Promise<{status:'returned'}>>().mockResolvedValue({status:'returned'});
  render(<ThemeProvider theme={theme}><AllocationClaimScreen view={{...view,stage:'confirm',operand:'10.2000'}} action={act}/></ThemeProvider>);
  const receipt=screen.getByLabelText(/保護原本に付された受付照合番号/);
  const confirm=screen.getByRole('button',{name:'本人確認して独立確認'}) as HTMLButtonElement;
  fireEvent.change(receipt,{target:{value:id.toUpperCase()}});
  expect(confirm.disabled).toBe(true);
  fireEvent.change(receipt,{target:{value:id}});
  expect(confirm.disabled).toBe(false);
  fireEvent.change(receipt,{target:{value:''}});
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/現在のパスワード/),{target:{value:'synthetic-password'}});
  fireEvent.click(screen.getByRole('button',{name:'確認できないため返戻'}));
  await waitFor(()=>expect(act).toHaveBeenCalledTimes(1));
  expect(act.mock.calls[0][0].get('decision')).toBe('returned');
  expect(act.mock.calls[0][0].get('sourceReceipt')).toBe('');
 });
});
