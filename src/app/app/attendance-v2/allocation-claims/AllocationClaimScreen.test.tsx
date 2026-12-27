// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ThemeProvider} from '@/components/ui/mui';
import theme from '@/theme';
import {AllocationClaimList,AllocationClaimScreen} from './AllocationClaimScreen';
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

describe('page-local claim phases',()=>{
 afterEach(()=>window.history.replaceState(null,'','/'));
 const root='/app/attendance-v2/allocation-claims';
 const second='a0000000-0000-4000-8000-000000000002';
 const after='90000000-0000-4000-8000-000000000001';
 const tasks=[view,{...view,caseId:second,stage:'confirm' as const}];
 it('filters only this page and carries the fixed phase through detail and return without changing the cursor',()=>{
  window.history.replaceState(null,'',root+'?after='+after);
  const {rerender}=render(<AllocationClaimList tasks={tasks} nextCursor={second} after={after}/>);
  expect(screen.getAllByRole('link',{name:'担当案件を確認'})).toHaveLength(2);
  fireEvent.click(screen.getByRole('button',{name:'独立確認の対象 1件'}));
  const suffix='?after='+after+'#claims-confirm';
  expect(screen.queryByText(id)).toBeNull();
  expect(screen.getByRole('link',{name:'担当案件を確認'}).getAttribute('href')).toBe(root+'/'+second+suffix);
  expect(screen.getByRole('link',{name:'次の担当案件'}).getAttribute('href')).toBe(root+'?after='+second+'#claims-confirm');
  rerender(<AllocationClaimScreen view={{...view,caseId:second,stage:'confirm',operand:'1',canAct:false}} returnAfter={after}/>);
  expect(screen.getByRole('link',{name:'担当一覧へ戻る'}).getAttribute('href')).toBe(root+suffix);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<AllocationClaimList tasks={[view]} nextCursor={null} after={after}/>);
  expect(screen.getByText(/このページに該当する案件はありません/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'すべて 1件'}));
  expect(screen.getByText(id)).toBeTruthy();
  expect(window.location.hash).toBe('');
  expect(window.location.search).toBe('?after='+after);
 });
 it('matches only a full receipt within the selected phase and resets on paging',()=>{
  const {rerender}=render(<AllocationClaimList tasks={tasks} nextCursor={after}/>);
  const field=()=>screen.getByRole('textbox',{name:/受付照合番号で絞り込む/});
  const enter=(value:string)=>fireEvent.change(field(),{target:{value}});
  enter(id.slice(0,-1));
  expect(screen.queryByRole('link',{name:'担当案件を確認'})).toBeNull();
  enter('synthetic-unknown');
  expect(screen.getAllByRole('link').every(a=>!a.getAttribute('href')?.includes('synthetic-unknown'))).toBe(true);
  expect(window.location.href).not.toContain('synthetic-unknown');
  enter(id);
  expect(screen.getByRole('link',{name:'担当案件を確認'}).getAttribute('href')).toBe(root+'/'+id);
  fireEvent.click(screen.getByRole('button',{name:'独立確認の対象 1件'}));
  expect(screen.queryByRole('link',{name:'担当案件を確認'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'番号の絞り込みを解除'}));
  expect(document.activeElement).toBe(field());
  expect(screen.getByRole('link',{name:'担当案件を確認'}).getAttribute('href')).toBe(root+'/'+second+'#claims-confirm');
  enter(id);
  rerender(<AllocationClaimList tasks={[tasks[1]]} after={after} nextCursor={null}/>);
  expect((field() as HTMLInputElement).value).toBe('');
  expect(screen.getByText(second)).toBeTruthy();
 });
 it('never forwards unrecognized fragment text',()=>{
  window.history.replaceState(null,'',root+'#claims-confirm&private-value');
  render(<AllocationClaimList tasks={tasks} nextCursor={null}/>);
  expect(screen.getAllByRole('link',{name:'担当案件を確認'})).toHaveLength(2);
  expect(document.body.innerHTML).not.toContain('private-value');
 });
});

it.each(['confirmed','returned'] as const)('drops the previous page and detail after %s, with a safe exit for an unavailable inbox',async status=>{
 const path='/app/attendance-v2/allocation-claims';
 for(const inboxAvailable of [true,false]){
  const action=vi.fn(async()=>({status,inboxAvailable}));
  const {unmount}=render(<ThemeProvider theme={theme}><AllocationClaimScreen
    view={{...view,stage:'confirm',operand:'1'}} action={action}
    returnAfter="90000000-0000-4000-8000-000000000001"/></ThemeProvider>);
  fireEvent.change(screen.getByLabelText(/保護原本に付された受付照合番号/),{target:{value:id}});
  fireEvent.change(screen.getByLabelText(/現在のパスワード/),{target:{value:'synthetic-password'}});
  fireEvent.click(screen.getByRole('button',{name:status==='confirmed'?'本人確認して独立確認':'確認できないため返戻'}));
  await screen.findByText(/処理した案件は確認担当/);
  expect(screen.getByRole('link').getAttribute('href')).toBe(inboxAvailable?path:'/app');
  expect(action).toHaveBeenCalledOnce();
  unmount();
 }
});
