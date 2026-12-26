// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReviewExternalWorkPage from '@/app/app/attendance-v2/admin/external-work/page';
import type { ExternalWorkProjection } from './externalWorkModel';
import {
  ExternalWorkDateSelector, ExternalWorkEvidence, ExternalWorkOwnForm, ExternalWorkReviewerForm,
  type ExternalWorkActionResult,
} from './ExternalWorkPanels';

vi.mock('@/features/attendance-v2/external-work/externalWorkPorts', () => ({
  externalWorkPorts: { permitted: () => true },
}));
vi.mock('@/features/attendance-v2/external-work/externalWorkWeb', () => ({
  readReviewExternalWork: async () => ({ date, context: {}, tasks: [{ declaration: pending, workerLabel: '合成担当' }] }),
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
    expect(screen.getByDisplayValue('24:00')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('区間1 開始'), { target: { value: '22:15:03' } });
    changeDay();
    expect(screen.queryByRole('button', { name: submit })).toBeNull();
    expect(action).not.toHaveBeenCalled();
    resume();
    expect(screen.getByDisplayValue('22:15:03')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /2026-06-30/ }));
    fireEvent.click(button(submit));
    await screen.findByText(/未確認として記録しました/);
    expect(action).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String), kind: 'intervals', attest: true, reason: 'time',
      intervals: [{ from: '22:15:03', until: '24:00', contractOrder: 'earlier', scheduledStatus: 'unscheduled' }],
    });
    expect(screen.queryByText('使用者確認済み')).toBeNull();
    expect(readback().getAttribute('href')).toBe(href(own));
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
    resume();
    expect(screen.queryByRole('button', { name: confirm })).toBeNull();
    await act(async () => reject(new Error('synthetic lost reply')));
    const result = await screen.findByText(/同じ入力を再送せず/);
    await waitFor(() => expect(document.activeElement).toBe(result.closest('[role="status"]')));
    expect(screen.queryByText('合成担当')).toBeNull();
    expect(readback().getAttribute('href')).toBe(href(admin));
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
