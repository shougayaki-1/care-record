// @vitest-environment jsdom
import { cleanup,fireEvent,render,screen } from '@testing-library/react';
import { afterEach,describe,expect,it,vi } from 'vitest';
import { CloseCasePanel } from './CloseCasePanel';
import type { CloseCaseView,CloseOutcome } from './closeCaseWeb';
const ready:CloseCaseView={status:'ready',workerLabel:'合成職員',officeLabel:'合成事業所',expiresAt:'2099-07-01',
  periodStart:'2026-06-01',periodEndExclusive:'2026-07-01',missingDays:0,confirmedWorkedSeconds:3600,
  canReauthenticateWithPassword:true,days:[{day:'2026-06-03',state:'work',confirmedWorkedSeconds:3600}]};
const success='対象月の勤怠締めを記録しました。';
const readback='対象月は締め済みです。今回の操作による確定かは確認できません。';
afterEach(cleanup);
function mountAttempt(outcome:CloseOutcome){
  const action=vi.fn(async()=>outcome);
  const view=render(<CloseCasePanel lane="month" view={ready} action={action}/>);
  fireEvent.change(screen.getByLabelText(/現在のパスワード/),{target:{value:'合成'}});
  fireEvent.click(screen.getByRole('button',{name:'本人確認して勤怠を締める'}));
  return {action,...view};
}
describe('the closing state is not proof of this action succeeding',()=>{
  it('uses neutral status for an existing finalized case without a new action',()=>{
    render(<CloseCasePanel lane="month" view={{status:'finalized'}}/>);
    expect(screen.getByText(readback)).toBeTruthy();
    expect(screen.queryByText(success)).toBeNull();
  });
  it('shows success only for a confirmed action result',async()=>{
    const {action}=mountAttempt('confirmed');
    expect(await screen.findByText(success)).toBeTruthy();
    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(readback)).toBeNull();
  });
  it('an unknown action followed by a fresh finalized read does not attribute the result to this operation',async()=>{
    const {action,unmount}=mountAttempt('unknown');
    expect(await screen.findByText(/結果を確認できません。同じ操作を再送せず/)).toBeTruthy();
    expect(screen.queryByText(success)).toBeNull();
    unmount();
    render(<CloseCasePanel lane="month" view={{status:'finalized'}}/>);
    expect(screen.getByText(readback)).toBeTruthy();
    expect(screen.queryByText(success)).toBeNull();
    expect(action).toHaveBeenCalledTimes(1);
  });
});

describe('nonwork case readback', () => {
  const href = '/app/attendance-v2/admin/closing/nonwork/00000000-0000-4000-8000-000000000001';
  const nonwork: CloseCaseView = {
    status: 'ready', workerLabel: '合成職員', officeLabel: '合成事業所', expiresAt: '2099-07-01',
    workDate: '2026-06-03', kind: 'confirmed-no-work', canReauthenticateWithPassword: true,
  };
  it.each(['confirmed', 'unknown'] as const)('offers a GET for the same ticket after %s', async result => {
    const action = vi.fn(async () => result);
    render(<CloseCasePanel lane="nonwork" view={nonwork} action={action} nonworkReadbackHref={href} />);
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: '合成' } });
    fireEvent.click(screen.getByRole('button', { name: '本人確認して非勤務を記録' }));
    const link = await screen.findByRole('link', { name: 'この日の非勤務確認を読み直す' });
    expect(link.getAttribute('href')).toBe(href);
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '本人確認して非勤務を記録' })).toBeNull();
    expect(Boolean(screen.queryByText('この日の非勤務確認を記録しました。'))).toBe(result === 'confirmed');
    expect(action).toHaveBeenCalledTimes(1);
  });
});
