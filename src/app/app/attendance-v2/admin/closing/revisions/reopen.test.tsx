// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AttendanceReopen from './[caseId]/page';

const api = vi.hoisted(() => ({ prepareMonthReopen: vi.fn(), reopenAttendanceMonth: vi.fn() }));
vi.mock('../../../manualRevisionServer', () => api);
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not-found'); } }));

const caseId = 'fc12aa00-0000-4000-8000-000000000011';
const after = 'fc12aa00-0000-4000-8000-000000000010';
const root = '/app/attendance-v2/admin/closing/revisions';
const view = { periodStart: '2028-02-01', workDate: '2028-02-29', officeLabel: '合成事業所', workerLabel: '合成担当者',
  oldSeconds: 7200, newSeconds: 3600, canReauthenticateWithPassword: true };
const ticket = { status: 'ready', view, pin: { snapshot: 'synthetic-server-binding' } };
const page = (month = '2028-02') => AttendanceReopen({
  params: Promise.resolve({ caseId }), searchParams: Promise.resolve({ month, after }),
});
const button = () => screen.getByRole('button', { name: '本人確認して勤怠の締めを解除' });
const change = (name: RegExp, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
beforeEach(() => { vi.resetAllMocks(); api.prepareMonthReopen.mockResolvedValue(ticket); });
afterEach(cleanup);

describe('attendance-only reopening', () => {
  it('shows every independent approval before one password and keeps offsetting changes visible', async () => {
    const { periodStart, workerLabel, officeLabel, canReauthenticateWithPassword } = view;
    const changes = [
      { workDate: '2028-02-01', oldSeconds: 3601, newSeconds: 0 },
      { workDate: '2028-02-14', oldSeconds: 7200, newSeconds: 7200 },
      { workDate: '2028-02-29', oldSeconds: 0, newSeconds: 3601 },
    ];
    api.prepareMonthReopen.mockResolvedValue({ ...ticket, view: {
      periodStart, workerLabel, officeLabel, canReauthenticateWithPassword, changes,
    } });
    api.reopenAttendanceMonth.mockResolvedValue('reopened');
    render(await page());
    const list = screen.getByRole('list', { name: '訂正日ごとの実働' });
    const rows = screen.getAllByRole('listitem');
    expect(rows.map(row => row.querySelector('time')?.dateTime)).toEqual(changes.map(c => c.workDate));
    for (const row of rows) expect(row.textContent).toContain('承認済みの訂正');
    expect(rows[0].textContent).toContain('訂正承認後：確認済みの非勤務（0時間0分）');
    expect(rows[0].textContent).toContain('1時間0分1秒減少');
    expect(rows[1].textContent).toContain('訂正日の実働に増減はありません');
    expect(rows[2].textContent).toContain('旧確定：確認済みの非勤務（0時間0分）');
    expect(rows[2].textContent).toContain('1時間0分1秒増加');
    expect(screen.getByText('訂正日全体の実働に増減はありません。')).toBeTruthy();
    expect(screen.getByText(/全3日分を確認してから/)).toBeTruthy();
    expect(list.compareDocumentPosition(screen.getByLabelText(/現在のパスワード/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list.querySelector('button,input,select')).toBeNull();
    change(/締めを解除する理由/, '合成の変更をすべて確認');
    change(/現在のパスワード/, 'synthetic');
    fireEvent.click(button());
    await screen.findByText(/勤怠の締めを解除しました/);
    expect(api.reopenAttendanceMonth).toHaveBeenCalledExactlyOnceWith(ticket.pin, 'idle', expect.any(FormData));
    expect([...api.reopenAttendanceMonth.mock.calls[0][2].keys()].sort()).toEqual(['password', 'reason']);
    expect(screen.queryByText(/承認済みの訂正/)).toBeNull();
  });
  it.each([
    [3600, 0, '旧確定：1時間0分 → 訂正承認後：確認済みの非勤務（0時間0分）', '減少'],
    [0, 3600, '旧確定：確認済みの非勤務（0時間0分） → 訂正承認後：1時間0分', '増加'],
  ] as const)('distinguishes the confirmed non-work side of a %i → %i correction', async (oldSeconds, newSeconds, summary, sign) => {
    api.prepareMonthReopen.mockResolvedValue({ ...ticket, view: { ...view, oldSeconds, newSeconds } });
    render(await page());
    expect(screen.getByText(summary)).toBeTruthy();
    expect(screen.getByText('訂正日の実働の差：1時間0分' + sign)).toBeTruthy();
    expect(button().hasAttribute('disabled')).toBe(true);
    expect(api.reopenAttendanceMonth).not.toHaveBeenCalled();
  });
  it.each([[3600, '訂正日の実働の差：1時間0分減少'], [7201, '訂正日の実働の差：0時間0分1秒増加'], [7200, '訂正日の実働に増減はありません。']] as const)(
    'shows the admitted difference for %i seconds and ignores an unrelated return cursor', async (newSeconds, label) => {
      api.prepareMonthReopen.mockResolvedValue({ ...ticket, view: { ...view, newSeconds } });
      const { container } = render(await page('2028-03'));
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.getByRole('link', { name: '締め直し一覧へ' }).getAttribute('href')).toBe(root + '?month=2028-02');
      expect(container.innerHTML).not.toContain(ticket.pin.snapshot);
    });
  it('keeps invalid reasons editable without starting reauthentication', async () => {
    render(await page());
    for (const value of ['   ', '行1\n行2', 'a\u200bb', '記'.repeat(501)]) {
      change(/締めを解除する理由/, value);
      expect(button().hasAttribute('disabled')).toBe(true);
      fireEvent.submit(button().closest('form')!);
    }
    expect(screen.getByText(/解除理由は500文字以内/)).toBeTruthy();
    change(/締めを解除する理由/, '𠮷'.repeat(500));
    expect(button().hasAttribute('disabled')).toBe(false);
    expect(api.reopenAttendanceMonth).not.toHaveBeenCalled();
  });
  it.each(['held', 'unknown', 'reopened'])('discards the old ticket and preserves return scope after %s', async outcome => {
    let finish!: (result: string) => void;
    api.reopenAttendanceMonth.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(await page());
    change(/締めを解除する理由/, '合成の時刻訂正');
    change(/現在のパスワード/, 'synthetic');
    fireEvent.click(button());
    await screen.findByText(/締めの解除処理中/);
    expect(screen.queryByText(/合成担当者|旧確定：/)).toBeNull();
    expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
    expect(api.reopenAttendanceMonth).toHaveBeenCalledExactlyOnceWith(ticket.pin, 'idle', expect.any(FormData));
    expect(api.reopenAttendanceMonth.mock.calls[0][2].get('reason')).toBe('合成の時刻訂正');
    await act(async () => { finish(outcome); });
    const query = '?month=2028-02&after=' + after;
    expect(screen.getByRole('link', { name: '現在の状態を確認' }).getAttribute('href')).toBe(root + '/' + caseId + query);
    expect(screen.getByRole('link', { name: '締め直し一覧へ' }).getAttribute('href')).toBe(root + query);
    expect(screen.queryByRole('button', { name: /本人確認して/ })).toBeNull();
    expect(screen.queryByText(/合成担当者|旧確定：/)).toBeNull();
    expect(screen.getByRole('status').textContent).toContain(outcome === 'reopened' ? '解除しました' :
      outcome === 'held' ? '解除できませんでした' : '再送せず');
  });
  it('treats a lost response as unknown and never renders the error or retries', async () => {
    api.reopenAttendanceMonth.mockRejectedValue(new Error('synthetic-internal'));
    render(await page());
    change(/締めを解除する理由/, '合成の時刻訂正');
    change(/現在のパスワード/, 'synthetic');
    fireEvent.click(button());
    await screen.findByText(/再送せず、現在の状態を確認/);
    expect(screen.queryByText(/合成担当者|synthetic-internal/)).toBeNull();
    expect(screen.queryByRole('button', { name: /本人確認して/ })).toBeNull();
    expect(api.reopenAttendanceMonth).toHaveBeenCalledOnce();
  });
  it('does not expose an executable form without password reauthentication', async () => {
    api.prepareMonthReopen.mockResolvedValue({ ...ticket, view: { ...view, canReauthenticateWithPassword: false } });
    render(await page());
    expect(screen.getByText(/本人確認を利用できません/)).toBeTruthy();
    expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
  });
});

it('discards the reason and password when the same case is read with a new correction', async () => {
  const { rerender } = render(await page());
  change(/締めを解除する理由/, '旧版の合成理由');
  change(/現在のパスワード/, 'synthetic');
  api.prepareMonthReopen.mockResolvedValue({ ...ticket, view: { ...view, newSeconds: 7201 },
    pin: { snapshot: 'new-synthetic-binding' } });
  rerender(await page());
  expect(screen.getByText('訂正日の実働の差：0時間0分1秒増加')).toBeTruthy();
  expect((screen.getByLabelText(/現在のパスワード/) as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText(/締めを解除する理由/) as HTMLTextAreaElement).value).toBe('');
  expect((button() as HTMLButtonElement).disabled).toBe(true);
  expect(api.reopenAttendanceMonth).not.toHaveBeenCalled();
});

it('asks for a recovery reason and shows that the month is still open after review', async () => {
  const { periodStart, workerLabel, officeLabel, canReauthenticateWithPassword, workDate, oldSeconds, newSeconds } = view;
  api.prepareMonthReopen.mockResolvedValue({ ...ticket, view: {
    periodStart, workerLabel, officeLabel, canReauthenticateWithPassword, recovery: true, changes: [{ workDate, oldSeconds, newSeconds }],
  } });
  api.reopenAttendanceMonth.mockResolvedValue('recovered');
  render(await page());
  expect(screen.getByText(/提供記録が変わりました/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /勤怠の締めを解除/ })).toBeNull();
  change(/再確認の理由/, '合成の提供記録と全日を照合');
  change(/現在のパスワード/, 'synthetic');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '本人確認して全変更を再確認' })));
  expect(screen.getByRole('status').textContent).toContain('まだ締めていません');
  expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
  expect(api.reopenAttendanceMonth).toHaveBeenCalledTimes(1);
});
