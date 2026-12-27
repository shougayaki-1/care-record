// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OwnExternalWorkPage from '@/app/app/attendance-v2/me/external-work/page';
import ReviewExternalWorkPage from '@/app/app/attendance-v2/admin/external-work/page';
import type { ExternalWorkProjection } from './externalWorkModel';
import {
  ExternalWorkDateSelector, ExternalWorkEvidence, ExternalWorkOwnForm, ExternalWorkReviewerForm,
  type ExternalWorkActionResult,
} from './ExternalWorkPanels';

vi.mock('@/features/attendance-v2/external-work/externalWorkPorts', () => ({
  externalWorkPorts: { permitted: () => true },
}));
const api=vi.hoisted(()=>({read:vi.fn(),review:vi.fn(),own:vi.fn()}));
vi.mock('@/features/attendance-v2/external-work/externalWorkWeb', () => ({
  reviewExternalWork:api.review,readOwnExternalWork:api.own,
  readReviewExternalWork: async () => api.read() ?? ({ date, context: {}, tasks: [{ declaration: pending, workerLabel: '合成担当' }] }),
}));
afterEach(cleanup);
const date = '2026-06-30';
const own = '/app/attendance-v2/me/external-work';
const admin = '/app/attendance-v2/admin/external-work';
const href = (path: string) => path + '?date=' + date;
const pending: ExternalWorkProjection = {
  id: '57200000-0000-4000-8000-000000000001', status: 'pending', reason: null, kind: 'intervals',
  intervals: [{ startSecond: 79201, endSecond: 86400, contractOrder: 'earlier', scheduledStatus: 'unscheduled' }],
};
const button = (name: string) => screen.getByRole('button', { name });
const changeDay = () => fireEvent.change(screen.getByLabelText(/勤務日（日本時間）/), { target: { value: '2026-06-29' } });
const submit = '未確認の申告として提出する';
const confirm = 'この申告を確認済みにする';
const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
const resume = () => fireEvent.click(button(date + ' の操作に戻る'));
const readback = () => screen.getByRole('link', { name: '現在の申告状況を確認する' });

describe('external work day and outcome', () => {
  it('keeps exact times for a correction on the admitted day and drops the obsolete status after submit', async () => {
    const action = vi.fn(async (): Promise<ExternalWorkActionResult> => 'submitted');
    const current = { ...pending, status: 'confirmed' as const };
    render(<ExternalWorkDateSelector date={date} path={own}>
      <ExternalWorkOwnForm current={current} date={date} href={href(own)} action={action}>
        <ExternalWorkEvidence data={current}/>
      </ExternalWorkOwnForm>
    </ExternalWorkDateSelector>);
    fireEvent.click(button('訂正版を作成する'));
    expect(screen.getByDisplayValue('22:00:01')).toBeTruthy();
    expect(screen.getByText(/所定区分に変更はありません/)).toBeTruthy();
    expect(screen.getByDisplayValue('24:00')).toBeTruthy();
    expect(canUnload()).toBe(true);
    const start = screen.getByLabelText('区間1 開始');
    fireEvent.change(start, { target: { value: '21:00' } });
    expect(canUnload()).toBe(false);
    fireEvent.change(start, { target: { value: '22:00:01' } });
    expect(canUnload()).toBe(true);
    fireEvent.change(screen.getByLabelText('区間1 開始'), { target: { value: '22:15:03' } });
    changeDay();
    expect(canUnload()).toBe(false);
    expect(screen.queryByRole('button', { name: submit })).toBeNull();
    expect(action).not.toHaveBeenCalled();
    resume();
    expect(screen.getByDisplayValue('22:15:03')).toBeTruthy();
    const changes = screen.getByRole('region', { name: '訂正前後の違い' });
    expect(changes.textContent).toContain('訂正前だけにある区間（1件）22:00:01〜24:00');
    expect(changes.textContent).toContain('訂正後だけにある区間（1件）22:15:03〜24:00');
    fireEvent.click(screen.getByRole('checkbox', { name: /2026-06-30/ }));
    fireEvent.click(button(submit));
    await screen.findByText(/未確認として記録しました/);
    expect(action).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String), kind: 'intervals', attest: true, reason: 'time',
      intervals: [{ from: '22:15:03', until: '24:00', contractOrder: 'earlier', scheduledStatus: 'unscheduled' }],
    });
    expect(screen.queryByText('使用者確認済み')).toBeNull();
    expect(readback().getAttribute('href')).toBe(href(own));
    expect(canUnload()).toBe(true);
  });

  it('retains the lock and the original day across a date edit and a lost review reply', async () => {
    let reject!: (error: Error) => void;
    const action = vi.fn(() => new Promise<ExternalWorkActionResult>((_, fail) => { reject = fail; }));
    render(<ExternalWorkDateSelector date={date} path={admin}>
      <ExternalWorkReviewerForm workerLabel="合成担当" data={pending} date={date} href={href(admin)} action={action}/>
    </ExternalWorkDateSelector>);
    expect(screen.getByText('使用者確認待ち')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '合成担当' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /2026-06-30/ }));
    changeDay();
    expect(screen.queryByRole('button', { name: confirm })).toBeNull();
    expect(screen.queryByRole('button', { name: '訂正を依頼する' })).toBeNull();
    resume();
    fireEvent.click(button(confirm));
    expect(screen.queryByText('使用者確認待ち')).toBeNull();
    changeDay();
    expect(canUnload()).toBe(false);
    resume();
    expect(screen.queryByRole('button', { name: confirm })).toBeNull();
    await act(async () => reject(new Error('synthetic lost reply')));
    const result = await screen.findByText(/同じ入力を再送せず/);
    await waitFor(() => expect(document.activeElement).toBe(result.closest('[role="status"]')));
    expect(screen.queryByText('合成担当')).toBeNull();
    expect(readback().getAttribute('href')).toBe(href(admin));
    expect(canUnload()).toBe(true);
    expect(action).toHaveBeenCalledOnce();
  });

  it('does not reuse the confirmation checkbox after an independent fresh read', async () => {
    const page = () => ReviewExternalWorkPage({ searchParams: Promise.resolve({ date }) });
    const { rerender } = render(await page());
    fireEvent.click(screen.getByRole('checkbox'));
    expect((button(confirm) as HTMLButtonElement).disabled).toBe(false);
    rerender(await page());
    expect((button(confirm) as HTMLButtonElement).disabled).toBe(true);
  });

  it('replaces the unsubmitted message only after an explicit no-work declaration', async () => {
    const action = vi.fn(async (): Promise<ExternalWorkActionResult> => 'submitted');
    render(<ExternalWorkOwnForm current={null} date={date} href={href(own)} action={action}>未申告</ExternalWorkOwnForm>);
    expect((button(submit) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'この日の外部勤務' }));
    fireEvent.click(screen.getByRole('option', { name: '外部勤務なしと明示' }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button(submit));
    await screen.findByText(/未確認として記録しました/);
    expect(screen.queryByText('未申告')).toBeNull();
    expect(action).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String), kind: 'no-external-work', attest: true, reason: 'initial', intervals: [],
    });
  });

  it('keeps an unconfirmed overlap returnable without enabling approval', async () => {
    const action = vi.fn(async (): Promise<ExternalWorkActionResult> => 'returned');
    render(<ExternalWorkReviewerForm workerLabel="合成担当" date={date} href={href(admin)} action={action}
      data={{ ...pending, intervals: [...pending.intervals, ...pending.intervals] }}/>);
    expect((button(confirm) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '差し戻し理由' }));
    fireEvent.click(screen.getByRole('option', { name: '申告区間が重複' }));
    fireEvent.click(button('訂正を依頼する'));
    await screen.findByText(/申告を差し戻しました/);
    expect(screen.queryByText('使用者確認待ち')).toBeNull();
    expect(action).toHaveBeenCalledExactlyOnceWith({ requestId: expect.any(String), action: 'returned', reason: 'overlap' });
  });

  it('does not offer an initial declaration without the separate submit grant', () => {
    render(<ExternalWorkOwnForm current={null} date={date} href={href(own)}>未申告</ExternalWorkOwnForm>);
    expect(screen.getByText('未申告')).toBeTruthy();
    expect(screen.getByText(/閲覧のみ/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

it('keeps exact conflicting intervals and unknowns submitable, with the original row numbers', async()=>{
  const action=vi.fn().mockResolvedValue('submitted');
  render(<ExternalWorkOwnForm current={null} date={date} href={href(own)} action={action}>{null}</ExternalWorkOwnForm>);
  const fill=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  fill('区間1 開始','11:00');
  fill('区間1 終了','10:00');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button(submit));
  expect(action).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByLabelText('区間1 終了'));
  fill('区間1 終了','12:00');
  expect(screen.queryByText(/開始・終了・区間数/)).toBeNull();
  fireEvent.click(button('勤務区間を追加'));
  fill('区間2 開始','09:00');
  fill('区間2 終了','11:00');
  expect(screen.queryByText(/重複しています/)).toBeNull();
  expect(screen.queryByText('重複する時間帯（日本時間）')).toBeNull();
  fill('区間2 終了','11:00:01');
  expect(screen.getByText('11:00〜11:00:01（区間1・2）')).toBeTruthy();
  fireEvent.click(button('区間2の開始に戻る'));
  expect(document.activeElement).toBe(screen.getByLabelText('区間2 開始'));
  expect(action).not.toHaveBeenCalled();
  expect(screen.getByText(/区間2は区間1と重複しています。契約順が不明です。所定区分が不明です。/)).toBeTruthy();
  expect((button(submit) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button(submit));
  await screen.findByText(/本人の申告を未確認として/);
  expect(action).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({intervals:[
    {from:'11:00',until:'12:00',contractOrder:'unknown',scheduledStatus:'unknown'},
    {from:'09:00',until:'11:00:01',contractOrder:'unknown',scheduledStatus:'unknown'},
  ]}));
});

it('shows every nested overlap to the reviewer without enabling confirmation',async()=>{
  const action=vi.fn().mockResolvedValue('returned');
  const intervals=[[1,100],[10,20],[80,90],[100,101]].map(([startSecond,endSecond])=>({...pending.intervals[0],startSecond,endSecond}));
  render(<ExternalWorkReviewerForm data={{...pending,intervals}} date={date} href={href(admin)} workerLabel="合成人物" action={action}/>);
  expect(screen.getByText('区間1は区間2・3と重複しています。')).toBeTruthy();
  expect(screen.queryByText(/区間4は/)).toBeNull();
  expect((button(confirm) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(screen.getByRole('option',{name:'申告区間が重複'}));
  fireEvent.click(button('訂正を依頼する'));
  await screen.findByText(/申告を差し戻しました/);
  expect(action).toHaveBeenCalledExactlyOnceWith({requestId:expect.any(String),action:'returned',reason:'overlap'});
});

it('filters the authorized read in place and never restores an attempted review after switching groups',async()=>{
  const task=(workerLabel:string,id:string,change:Partial<ExternalWorkProjection>)=>({
    workerLabel,declaration:{...pending,...change,id:pending.id.slice(0,-1)+id},
  });
  api.read.mockReturnValueOnce({date,context:{},tasks:[
    task('担当甲','1',{}),
    task('担当乙','2',{intervals:[...pending.intervals,...pending.intervals]}),
    task('担当丙','3',{status:'returned',reason:'overlap'}),
    task('担当丁','4',{status:'confirmed',kind:'no-external-work',intervals:[]}),
    task('担当戊','5',{intervals:[{...pending.intervals[0],contractOrder:'unknown'}]}),
  ]});
  api.review.mockResolvedValueOnce('unknown');
  render(await ReviewExternalWorkPage({searchParams:Promise.resolve({date})}));
  const select=(name:string)=>{
    fireEvent.mouseDown(screen.getByRole('combobox',{name:'読込時の申告状況で絞り込む'}));
    fireEvent.click(screen.getByRole('option',{name}));
  };
  select('確認待ち（重複・不明あり）（2件）');
  expect(screen.getAllByRole('button',{name:confirm}).every(b=>(b as HTMLButtonElement).disabled)).toBe(true);
  expect(screen.getAllByRole('button',{name:'訂正を依頼する'})).toHaveLength(2);
  expect(screen.queryByRole('heading',{name:'担当甲'})).toBeNull();
  select('使用者確認済み（1件）');
  expect(screen.getByRole('heading',{name:'担当丁'})).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  select('差し戻し（1件）');
  expect(screen.getByRole('heading',{name:'担当丙'})).toBeTruthy();
  expect(api.review).not.toHaveBeenCalled();
  const ready='確認待ち（重複・不明なし）（1件）';
  select(ready);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button(confirm));
  await screen.findByText(/同じ入力を再送せず/);
  select('すべて（5件）');
  select(ready);
  expect(screen.queryByRole('button',{name:confirm})).toBeNull();
  expect(readback().getAttribute('href')).toBe(href(admin));
  expect(api.review).toHaveBeenCalledOnce();
  expect(api.review.mock.calls[0][0].task.workerLabel).toBe('担当甲');
});

it('compares duplicate intervals by occurrence, including classification-only changes and explicit no-work', () => {
  const action = vi.fn();
  const current = { ...pending, intervals: [...pending.intervals, ...pending.intervals] };
  render(<ExternalWorkOwnForm current={current} date={date} href={href(own)} action={action}>{null}</ExternalWorkOwnForm>);
  fireEvent.click(button('訂正版を作成する'));
  const changes = () => screen.getByRole('region', { name: '訂正前後の違い' }).textContent;
  expect(changes()).toContain('変更はありません');
  fireEvent.click(button('区間1を削除'));
  expect(changes()).toContain('訂正前だけにある区間（1件）');
  expect(changes()).not.toContain('訂正後だけ');
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '区間1 所定区分' }));
  fireEvent.click(screen.getByRole('option', { name: '所定' }));
  expect(changes()).toContain('訂正前だけにある区間（2件）');
  expect(changes()).toContain('訂正後だけにある区間（1件）22:00:01〜24:00 ／ この雇用主より先に締結 ／ 所定');
  fireEvent.click(button('勤務区間を追加'));
  expect(screen.queryByRole('region', { name: '訂正前後の違い' })).toBeNull();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'この日の外部勤務' }));
  fireEvent.click(screen.getByRole('option', { name: '外部勤務なしと明示' }));
  expect(changes()).toContain('「外部勤務なし」に変更');
  expect(changes()).not.toContain('訂正後だけ');
  expect(action).not.toHaveBeenCalled();
  expect(current.intervals).toHaveLength(2);
});

describe('own external work version comparison after a fresh read', () => {
  const prior = { ...pending, id: '57200000-0000-4000-8000-000000000002', status: 'confirmed' as const };
  async function open(current: ExternalWorkProjection | null, previousConfirmed: ExternalWorkProjection | null) {
    api.own.mockResolvedValueOnce({ receipt: { workDate: date, current, previousConfirmed, submitGrant: null } });
    return OwnExternalWorkPage({ searchParams: Promise.resolve({ date }) });
  }
  it('marks only unmatched occurrences on a returned revision without granting write access', async () => {
    const current = { ...pending, status: 'returned' as const, reason: 'overlap' as const,
      intervals: [...pending.intervals, ...pending.intervals] };
    const { rerender } = render(await open(current, prior));
    expect(screen.getByText('現在の申告のみ：').parentElement?.textContent).toContain('区間2');
    expect(screen.queryByText('前の確認済み版のみ：')).toBeNull();
    expect(screen.getByText(/差し戻し理由：申告区間が重複/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '訂正版を作成する' })).toBeNull();
    expect(document.body.innerHTML).not.toContain(prior.id);
    rerender(await open(pending, null));
    expect(screen.queryByText(/前の確認済み版|現在の申告のみ/)).toBeNull();
    rerender(await open(null, null));
    expect(screen.getByText(/この日は未申告/)).toBeTruthy();
  });
  it('compares classifications and explicit no-work, never borrowing confirmation', async () => {
    const changed = { ...pending, intervals: [{ ...pending.intervals[0], contractOrder: 'later' as const }] };
    const { rerender } = render(await open(changed, prior));
    expect(screen.getByText('現在の申告のみ：').parentElement?.textContent).toContain('後に締結');
    expect(screen.getByText('前の確認済み版のみ：').parentElement?.textContent).toContain('先に締結');
    rerender(await open({ ...pending, kind: 'no-external-work', intervals: [] }, prior));
    expect(screen.getByText(/現在の申告だけにある区間：0件。前の確認済み版だけにある区間：1件/)).toBeTruthy();
    expect(screen.getByText('この日の外部勤務なしと明示した申告')).toBeTruthy();
    rerender(await open(pending, prior));
    expect(screen.getByText(/所定区分は同じです/)).toBeTruthy();
    expect(screen.getByText('使用者確認待ち')).toBeTruthy();
  });
});

it('blocks day reload until all independent reviews settle, including hidden submissions', async () => {
  const finish: ((value: ExternalWorkActionResult) => void)[] = [];
  const action = vi.fn(() => new Promise<ExternalWorkActionResult>(resolve => finish.push(resolve)));
  render(<ExternalWorkDateSelector date={date} path={admin}>
    {['甲', '乙'].map((label, index) => <ExternalWorkReviewerForm key={label} workerLabel={label}
      data={{ ...pending, id: '57200000-0000-4000-8000-00000000000' + (index + 1) }}
      date={date} href={href(admin)} action={action} />)}
  </ExternalWorkDateSelector>);
  const reload = button('この日を確認') as HTMLButtonElement;
  expect(reload.disabled).toBe(false);
  for (const check of screen.getAllByRole('checkbox')) fireEvent.click(check);
  for (const send of screen.getAllByRole('button', { name: confirm })) fireEvent.click(send);
  changeDay();
  expect(reload.disabled).toBe(true);
  expect(screen.getByText(/2026-06-30 の処理中です（2件）/)).toBeTruthy();
  expect(fireEvent.submit(reload.form!)).toBe(false);
  await act(async () => finish[1]('confirmed'));
  expect(reload.disabled).toBe(true);
  expect(fireEvent.submit(reload.form!)).toBe(false);
  await act(async () => finish[0]('unknown'));
  expect(reload.disabled).toBe(false);
  resume();
  expect(screen.queryByRole('button', { name: confirm })).toBeNull();
  expect(action).toHaveBeenCalledTimes(2);
});

it('blocks a same-day refresh during the worker submission and restores it after a receipt', async () => {
  let finish!: (value: ExternalWorkActionResult) => void;
  const action = vi.fn(() => new Promise<ExternalWorkActionResult>(resolve => { finish = resolve; }));
  render(<ExternalWorkDateSelector date={date} path={own}>
    <ExternalWorkOwnForm current={pending} date={date} href={href(own)} action={action}>{null}</ExternalWorkOwnForm>
  </ExternalWorkDateSelector>);
  fireEvent.click(button('訂正版を作成する'));
  fireEvent.change(screen.getByLabelText('区間1 開始'), { target: { value: '22:30' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button(submit));
  const reload = button('この日を確認') as HTMLButtonElement;
  expect(reload.disabled).toBe(true);
  expect(fireEvent.submit(reload.form!)).toBe(false);
  await act(async () => finish('submitted'));
  expect(reload.disabled).toBe(false);
  expect(readback().getAttribute('href')).toBe(href(own));
  expect(action).toHaveBeenCalledOnce();
});
