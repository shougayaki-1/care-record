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
