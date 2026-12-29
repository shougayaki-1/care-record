// @vitest-environment jsdom
import { cleanup,fireEvent,render,screen } from '@testing-library/react';
import { afterEach,describe,expect,it,vi } from 'vitest';
import { closeNavigation } from './closeNavigation';
import { CloseCasePanel } from './CloseCasePanel';
import type { CloseCaseView,CloseOutcome } from './closeCaseWeb';
const ready:CloseCaseView={status:'ready',workerLabel:'合成職員',officeLabel:'合成事業所',expiresAt:'2099-07-01',
  periodStart:'2026-06-01',periodEndExclusive:'2026-07-01',missingDays:0,confirmedWorkedSeconds:3600,
  canReauthenticateWithPassword:true,days:[{day:'2026-06-03',state:'work',confirmedWorkedSeconds:3600}]};
const success='対象月の勤怠締めを記録しました。';
const readback='対象月は締め済みです。今回の操作による確定かは確認できません。';
afterEach(cleanup);
function mountAttempt(outcome:CloseOutcome){
  const action=vi.fn(async()=>({outcome}));
  const view=render(<CloseCasePanel lane="month" view={ready} action={action}/>);
  fireEvent.change(screen.getByLabelText(/現在のパスワード/),{target:{value:'合成'}});
  fireEvent.click(screen.getByRole('button',{name:'本人確認して勤怠を締める'}));
  return {action,...view};
}
describe('the closing state is not proof of this action succeeding',()=>{
  it('renders an independently confirmed zero distinctly from an unresolved total', () => {
    const days = [{ day: '2026-06-03', state: 'confirmed-nonwork' as const, confirmedWorkedSeconds: 0 }];
    render(<CloseCasePanel lane="month" view={{ ...ready, confirmedWorkedSeconds: 0, days }} />);
    expect(screen.getByText('確認済み実働合計：0時間0分0秒')).toBeTruthy();
    expect(screen.queryByText('確認済み実働合計：未確定')).toBeNull();
  });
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
    const action = vi.fn(async () => ({ outcome: result }));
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
  it.each([true, false])('uses the fresh inbox decision after confirmation (another ticket %s)', async another => {
    const inboxHref = '/app/attendance-v2/admin/closing/inbox';
    const name = '担当の確認票一覧に戻る';
    const action = vi.fn(async () => ({ outcome: 'confirmed' as const, inboxHref: another ? inboxHref : undefined }));
    render(<CloseCasePanel lane="nonwork" view={nonwork} action={action} inboxHref={inboxHref} nonworkReadbackHref={href} />);
    expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(inboxHref);
    fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: '合成' } });
    fireEvent.click(screen.getByRole('button', { name: '本人確認して非勤務を記録' }));
    await screen.findByText('この日の非勤務確認を記録しました。');
    expect(screen.queryByRole('link', { name })?.getAttribute('href')).toBe(another ? inboxHref : undefined);
    expect(screen.getByRole('link', { name: 'この日の非勤務確認を読み直す' }).getAttribute('href')).toBe(href);
    expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
    expect(action).toHaveBeenCalledExactlyOnceWith('idle', expect.any(FormData));
  });
});

describe('monthly unresolved days', () => {
  const caseId = '00000000-0000-4000-8000-000000000001';
  const after = '00000000-0000-4000-8000-000000000002';
  const month = '2026-06';
  const incomplete: CloseCaseView = {
    status: 'incomplete', workerLabel: '合成職員', officeLabel: '合成事業所', expiresAt: '2099-07-01',
    periodStart: '2026-06-01', periodEndExclusive: '2026-07-01', missingDays: 2, confirmedWorkedSeconds: null,
    canReauthenticateWithPassword: true,
    days: [
      { day: '2026-06-01', state: 'unconfirmed', confirmedWorkedSeconds: null },
      { day: '2026-06-02', state: 'work', confirmedWorkedSeconds: 3600 },
      { day: '2026-06-03', state: 'confirmed-nonwork', confirmedWorkedSeconds: 0 },
      { day: '2026-06-04', state: 'unconfirmed', confirmedWorkedSeconds: null },
    ],
  };
  it('uses the first missing day ticket and keeps confirmed work and nonwork separate', () => {
    const action = vi.fn();
    const nav = closeNavigation(caseId, incomplete, { month, after }, 'workspace', null, null, undefined);
    const { rerender } = render(<CloseCasePanel lane="month" view={incomplete} navigation={nav} action={action} />);
    expect(screen.getByRole('link', { name: /最初の未確認日/ }).getAttribute('href')).toBe(
      '/app/attendance-v2/admin/closing/approved-month/' + caseId + '?month=2026-06&after=' + after + '&checkDay=2026-06-01#closing-day-review');
    fireEvent.click(screen.getByRole('button', { name: '勤務確認済み 1日' }));
    expect(screen.getByRole('listitem').textContent).toContain('2026-06-02');
    fireEvent.click(screen.getByRole('button', { name: '非勤務確認済み 1日' }));
    expect(screen.getByRole('listitem').textContent).toContain('2026-06-03');
    expect(screen.getByText('確認済み実働合計：未確定')).toBeTruthy();
    expect(screen.getByText(/締め・支払の期日は確認票の有効期限とは別/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'この日の担当審査を開く' })).toBeNull();
    rerender(<CloseCasePanel lane="month" view={incomplete} />);
    expect(screen.queryByRole('link', { name: /最初の未確認日/ })).toBeNull();
    expect(action).not.toHaveBeenCalled();
  });

  it('filters locally without granting day access and preserves the return cursor across unresolved days', () => {
    const action = vi.fn();
    const nav = closeNavigation(caseId, incomplete, { month, after, checkDay: '2026-06-01' }, 'workspace', null, null, undefined);
    const { rerender } = render(<CloseCasePanel lane="month" view={incomplete} navigation={nav} action={action} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: '未確認のみ 2日' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText('非勤務確認済み')).toBeNull();
    expect(screen.getByText('確認済み実働合計：未確定')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'この日の担当審査を開く' })).toBeNull();
    const link = screen.getByRole('link', { name: /次の未確認日/ });
    expect(link.textContent).toBe('次の未確認日へ');
    expect(link.getAttribute('href')).toBe('/app/attendance-v2/admin/closing/approved-month/' + caseId +
      '?month=2026-06&after=' + after + '&checkDay=2026-06-04#closing-day-review');
    fireEvent.click(screen.getByRole('button', { name: 'すべて 4日' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    const last = closeNavigation(caseId, incomplete, { month, after, checkDay: '2026-06-04' }, 'workspace', null, null, { day: '2026-06-04', initial: 0, correction: 0, hasMore: false });
    rerender(<CloseCasePanel lane="month" view={incomplete} navigation={last} action={action} />);
    expect(screen.queryByRole('link', { name: /次の未確認日/ })).toBeNull();
    expect(screen.getByRole('link', { name: /前の未確認日/ }).getAttribute('href')).toBe(
      '/app/attendance-v2/admin/closing/approved-month/' + caseId + '?month=2026-06&after=' + after + '&checkDay=2026-06-01#closing-day-review');
    expect(screen.getByText(/初回提出 0件、訂正 0件/).textContent).toContain('非勤務や確認済みとはみなしません');
    expect(screen.getByRole('link', { name: 'この日の担当審査を開く' }).getAttribute('href'))
      .toBe('/app/attendance-v2/initial-reviews/workbench?month=2026-06&workDate=2026-06-04&closing='+caseId+'&closingAfter='+after);
    expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
    expect(action).not.toHaveBeenCalled();
  });

  it('discards the old personal facts and allows only a fresh read after a stale confirmation', async () => {
    const nav = closeNavigation(caseId, ready, { month, after }, 'workspace', null, null, undefined);
    render(<CloseCasePanel lane="month" view={ready} navigation={nav} action={async () => ({ outcome: 'unavailable' })} />);
    fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: '合成' } });
    fireEvent.click(screen.getByRole('button', { name: '本人確認して勤怠を締める' }));
    const read = await screen.findByRole('link', { name: '現在の締め状態を確認' });
    expect(read.getAttribute('href')).toBe(nav.readbackHref);
    expect(screen.queryByText('合成職員')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
  });
});
