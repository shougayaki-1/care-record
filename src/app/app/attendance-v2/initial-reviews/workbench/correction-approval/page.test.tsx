// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Workbench from '../page';
import Detail from '../../[caseId]/revision/page';
import { CorrectionApproval } from './CorrectionApproval';
import Page from './page';

const api = vi.hoisted(() => ({
  workspace: vi.fn(), list: vi.fn(), read: vi.fn(), write: vi.fn(), closing: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));
vi.mock('../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: api.workspace }));
vi.mock('../../../admin/closing/closeCasesRoute', () => ({ readClosingReturn: api.closing }));
vi.mock('../../../admin/identity/additional/additionalIdentityWeb', () => ({
  pinWorkspace: (w: { sessionId: string }) => w.sessionId,
}));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({
  async rpc(name: string, params: unknown) {
    if (name === 'list_attendance_v2_pending_review_work_page') return api.list(params);
    if (name === 'read_attendance_v2_manual_revision') return api.read(params);
    if (name === 'write_attendance_v2_manual_revision') return api.write(params);
    throw Error('unexpected RPC');
  },
}) }));

const id = (n: number) => '29100000-0000-4000-8000-' + String(n).padStart(12, '0');
const workspace = { organizationId: id(1), actorId: id(2), sessionId: id(3) };
const month = '2026-06', workDate = month + '-28', after = id(4);
const filter = { month, workDate, after, kind: 'correction' };
const base = '/app/attendance-v2/initial-reviews/workbench';
const item = (n: number) => ({
  caseId: id(n), workDate, workerLabel: n === 6 ? '初回のみ' : '合成職員', kind: n === 6 ? 'initial' : 'correction',
});
const page = { status: 'ready', cases: [5, 6, 7, 8].map(item), nextCaseId: id(8) };
function revision(caseId: string, date = workDate) {
  const start = Date.parse(date + 'T09:00:00+09:00') / 1000;
  return {
    status: 'ready', state: 'pending', caseId, workDate: date, workerLabel: '合成職員',
    scope: { viewGrantVersion: 11, approveGrantVersion: 12 },
    version: 21, sourceRevision: 10, modeVersion: 7, policyVersion: 8,
    canReview: true, canSubmit: false, canWithdraw: false, heldForReseal: false,
    previousApprovedSeconds: caseId === id(5) ? 36000 : caseId === id(7) ? 32400 : null,
    proposedSeconds: 32400, reason: caseId === id(5) ? '終業時刻を訂正' : caseId === id(7) ? '休憩を移動' : '差し戻し後に再提出',
    intervals: [
      { kind: 'work', startSecond: start, endSecond: start + 18000 },
      { kind: 'break', startSecond: start + 18000, endSecond: start + 21600 },
      { kind: 'work', startSecond: start + 21600, endSecond: start + 36000 },
    ],
  };
}
const preview = (params: Record<string, string | string[] | undefined> = filter) => Page({ searchParams: Promise.resolve(params) });
const selectAll = () => {
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
  fireEvent.click(screen.getByRole('button', { name: '選択した3件を確認' }));
  return within(screen.getByRole('dialog')).getByRole('button', { name: '3件を承認' });
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  api.workspace.mockResolvedValue(workspace);
  api.list.mockResolvedValue({ data: page });
  api.read.mockImplementation(async ({ p_case_id }) => ({ data: revision(p_case_id) }));
  api.write.mockResolvedValue({ data: { status: 'confirmed', action: 'approve', version: 22 } });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

it('opens only on a visible correction and keeps the original authorized day, month and separate cursors', async () => {
  const closing = id(10), closingAfter = id(11);
  const href = '/app/attendance-v2/admin/closing/approved-month/' + closing + '?checkDay=' + workDate;
  api.closing.mockResolvedValue({ href, workspace: workspace.sessionId });
  const params = { ...filter, closing, closingAfter };
  const link = '訂正をまとめて確認';
  const view = render(await Workbench({ searchParams: Promise.resolve({ ...params, kind: 'initial' }) }));
  expect(screen.queryByRole('link', { name: link })).toBeNull();
  view.rerender(await Workbench({ searchParams: Promise.resolve(params) }));
  const query = '?month=' + month + '&workDate=' + workDate + '&after=' + after +
    '&kind=correction&closing=' + closing + '&closingAfter=' + closingAfter;
  expect(screen.getByRole('link', { name: link }).getAttribute('href')).toBe(base + '/correction-approval' + query);
  expect(api.read).not.toHaveBeenCalled();
  view.rerender(await preview(params));
  expect(screen.getByRole('link', { name: '対象日の担当案件へ' }).getAttribute('href')).toBe(base + query);
  expect(screen.getByRole('link', { name: '月締めに戻る' }).getAttribute('href')).toBe(href);
  expect(screen.getByRole('link', { name: '次の担当案件へ' }).getAttribute('href')).toBe(
    base + '?month=' + month + '&workDate=' + workDate + '&after=' + id(8) + '&kind=correction');
  expect(api.list).toHaveBeenCalledWith({ p_organization_id: workspace.organizationId,
    p_period_start: month + '-01', p_work_date: workDate, p_after_case_id: after });
  expect(api.closing).toHaveBeenLastCalledWith(closing, workDate, closingAfter);
});

it('separates old and proposed hours, then approves only the selected same-name, same-day case and rereads it', async () => {
  const element = await preview();
  for (const hidden of [...Object.values(workspace), 'snapshot', 'policyVersion', 'requestId', 'viewGrantVersion', id(6)]) {
    expect(JSON.stringify(element.props)).not.toContain(hidden);
  }
  const view = render(element);
  expect(api.read.mock.calls.map(([arg]) => arg.p_case_id)).toEqual([5, 7, 8, 5, 7, 8].map(id));
  expect(screen.getByText(/初回提出1件は対象外/)).toBeTruthy();
  expect(screen.queryByText('初回のみ')).toBeNull();
  expect(screen.getByText('直近承認版の実働：10時間0分')).toBeTruthy();
  expect(screen.getByText('直近承認版との差：1時間0分減少')).toBeTruthy();
  expect(screen.getByText(/実働合計に増減はありません/)).toBeTruthy();
  expect(screen.getByText('直近承認版の実働：承認済みの値なし')).toBeTruthy();
  expect(screen.getByText('申請理由：差し戻し後に再提出')).toBeTruthy();
  expect(screen.getAllByText('訂正後の実働（未承認）：9時間0分')).toHaveLength(3);
  expect(screen.getAllByText('休憩：14:00:00 ～ 15:00:00')).toHaveLength(3);
  expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(3);
  fireEvent.click(screen.getByRole('checkbox', { name: /2件目/ }));
  fireEvent.click(screen.getByRole('button', { name: '選択した1件を確認' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('申請理由：休憩を移動')).toBeTruthy();
  expect(dialog.queryByText('申請理由：終業時刻を訂正')).toBeNull();
  expect(api.write).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: '1件を承認' }));
  expect(await screen.findByText('承認しました。')).toBeTruthy();
  expect(api.write).toHaveBeenCalledExactlyOnceWith({
    p_organization_id: workspace.organizationId, p_case_id: id(7), p_action: 'approve',
    p_request_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    p_expected: { version: 21, sourceRevision: 10, modeVersion: 7, policyVersion: 8,
      scope: { viewGrantVersion: 11, approveGrantVersion: 12 } },
  });
  const statusLink = within(await screen.findByRole('region', { name: '2件目' })).getByRole('link', { name: '現在の状態を確認' });
  expect(statusLink.getAttribute('href')).toBe('/app/attendance-v2/initial-reviews/' + id(7) +
    '/revision?returnMonth=' + month + '&returnDay=' + workDate + '&returnAfter=' + after + '&returnKind=correction');
  api.read.mockResolvedValue({ data: { ...revision(id(7)), version: 22, state: 'approved', reason: null,
    canReview: false, proposedSeconds: null } });
  view.rerender(await Detail({ params: Promise.resolve({ caseId: id(7) }) }));
  expect(screen.getByText('承認済みの勤務・休憩（日本時間）')).toBeTruthy();
  expect(api.write).toHaveBeenCalledTimes(1);
});

it('supports several days on the exact monthly page, including an empty page after concurrent decisions', async () => {
  const other = month + '-27';
  api.list.mockResolvedValue({ data: { ...page, cases: [item(5), { ...item(7), workDate: other }] } });
  api.read.mockImplementation(async ({ p_case_id }) => ({ data: revision(p_case_id, p_case_id === id(7) ? other : workDate) }));
  const view = render(await preview({ month, after }));
  expect(screen.getByRole('checkbox', { name: new RegExp(other) })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: new RegExp(workDate) })).toBeTruthy();
  expect(api.list).toHaveBeenCalledWith({ p_organization_id: workspace.organizationId, p_period_start: month + '-01', p_after_case_id: after });
  api.list.mockResolvedValue({ data: { ...page, cases: [item(6)] } });
  view.rerender(await preview({ month, after }));
  expect(screen.getByText('このページに承認対象の訂正申請はありません。')).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getByRole('link', { name: '次の担当案件へ' })).toBeTruthy();
});

it('does not transfer selection to a new version on reload even when its visible fields match', async () => {
  const view = render(await preview());
  selectAll();
  api.read.mockImplementation(async ({ p_case_id }) => ({ data: { ...revision(p_case_id), version: 23 } }));
  view.rerender(await preview());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(3);
  expect(api.write).not.toHaveBeenCalled();
});

it('keeps the twentieth correction selectable without including the continuation or its initial submissions', async () => {
  const cases = Array.from({ length: 20 }, (_, i) => item(i + 10));
  api.list.mockResolvedValue({ data: { ...page, cases, nextCaseId: id(29) } });
  render(await preview());
  expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(20);
  expect(api.read).toHaveBeenCalledTimes(40);
  expect(screen.getByRole('link', { name: '次の担当案件へ' }).getAttribute('href')).toContain('&after=' + id(29));
  fireEvent.click(screen.getByRole('checkbox', { name: /^20件目/ }));
  fireEvent.click(screen.getByRole('button', { name: '選択した1件を確認' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '1件を承認' }));
  expect(await screen.findByText('承認しました。')).toBeTruthy();
  expect(api.write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ p_case_id: id(29) }));
});

it('rejects replay of an old approval after the server observes the new version', async () => {
  const pageElement = await preview();
  const approve = pageElement.props.children.props.rows[0].approve;
  expect(await approve()).toEqual({ ok: true, data: 'approved' });
  api.read.mockResolvedValue({ data: { ...revision(id(5)), version: 22, state: 'approved',
    reason: null, proposedSeconds: null, canReview: false } });
  expect(await approve()).toEqual({ ok: true, data: 'changed' });
  expect(api.write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ p_case_id: id(5) }));
});

it('keeps success, skips a newer resubmission, and independently verifies the following case', async () => {
  render(await preview());
  const confirm = selectAll();
  api.read.mockImplementation(async ({ p_case_id }) => ({
    data: { ...revision(p_case_id), version: p_case_id === id(7) ? 23 : 21 },
  }));
  fireEvent.click(confirm);
  expect(await screen.findByText(/送信終了.*承認成功2件、未送信0件、除外・保留1件/)).toBeTruthy();
  expect(screen.getByText(/承認対象から外れました/)).toBeTruthy();
  expect(api.write.mock.calls.map(([arg]) => arg.p_case_id)).toEqual([id(5), id(8)]);
  expect(new Set(api.write.mock.calls.map(([arg]) => arg.p_request_id)).size).toBe(2);
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it.each(['error', 'unexpected', 'rejected'])('stops on an %s action reply without exposing it or resending', async scenario => {
  const props = (await preview()).props.children.props;
  const approve = vi.fn();
  if (scenario === 'rejected') approve.mockRejectedValue(Error('sensitive details'));
  else if (scenario === 'error') approve.mockResolvedValue({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: 'sensitive details' } });
  else approve.mockResolvedValue({ ok: true, data: 'unexpected status' });
  render(<CorrectionApproval {...props} rows={[{ ...props.rows[0], approve }, ...props.rows.slice(1)]} />);
  fireEvent.click(selectAll());
  expect(await screen.findByText(/送信終了.*承認成功0件、未送信2件、結果不明1件/)).toBeTruthy();
  expect(screen.getByText(/結果が不明です。再送せず/)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText(/sensitive details|unexpected status/)).toBeNull();
  expect(approve).toHaveBeenCalledTimes(1);
  expect(api.write).not.toHaveBeenCalled();
});

it.each(['denied', 'malformed', 'exception', 'held'])('handles a %s read before the second write', async scenario => {
  render(await preview());
  const confirm = selectAll();
  api.read.mockImplementation(async ({ p_case_id }) => {
    if (p_case_id !== id(7)) return { data: revision(p_case_id) };
    if (scenario === 'exception') throw Error('untrusted read error');
    return { data: { status: scenario } };
  });
  fireEvent.click(confirm);
  if (scenario === 'held') {
    expect(await screen.findByText(/送信終了.*承認成功2件、未送信0件、除外・保留1件/)).toBeTruthy();
    expect(screen.getByText(/承認を保留しました/)).toBeTruthy();
    expect(api.write.mock.calls.map(([arg]) => arg.p_case_id)).toEqual([id(5), id(8)]);
  } else {
    expect(await screen.findByText(/送信終了.*承認成功1件、未送信1件、除外・保留1件/)).toBeTruthy();
    expect(screen.getByText(/承認できません。権限を確認/)).toBeTruthy();
    expect(api.write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ p_case_id: id(5) }));
  }
  expect(screen.queryByText(/untrusted read error/)).toBeNull();
});

it.each(['lost', 'denied', 'session', 'off'])('stops subsequent approvals on %s and leaves readback without resending', async scenario => {
  const view = render(await preview());
  const confirm = selectAll();
  if (scenario === 'session') api.workspace.mockResolvedValueOnce({ ...workspace, sessionId: id(22) });
  if (scenario === 'off') vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
  if (scenario === 'lost') api.write.mockRejectedValueOnce(Error('untrusted detail'));
  if (scenario === 'denied') api.write.mockResolvedValueOnce({ data: { status: 'denied' } });
  fireEvent.click(confirm);
  expect(await screen.findByText(/送信終了.*承認成功0件、未送信2件/)).toBeTruthy();
  if (scenario === 'lost') expect(screen.getByText(/結果が不明です。再送せず/)).toBeTruthy();
  expect(api.write).toHaveBeenCalledTimes(['session', 'off'].includes(scenario) ? 0 : 1);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText(/申請理由|合成職員|untrusted detail/)).toBeNull();
  const links = await screen.findAllByRole('link', { name: '現在の状態を確認' });
  expect(links).toHaveLength(3);
  if (scenario === 'lost') {
    const url = new URL(links[0].getAttribute('href')!, 'https://example.invalid');
    expect(url.pathname).toBe('/app/attendance-v2/initial-reviews/' + id(5) + '/revision');
    api.read.mockResolvedValue({ data: { ...revision(id(5)), state: 'approved', version: 22,
      reason: null, canReview: false, proposedSeconds: null, previousApprovedSeconds: 32400 } });
    view.rerender(await Detail({ params: Promise.resolve({ caseId: id(5) }),
      searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) }));
    expect(screen.getByText('承認済みの勤務・休憩（日本時間）')).toBeTruthy();
    expect(screen.getByRole('link', { name: '担当案件一覧へ戻る' }).getAttribute('href')).toBe(
      base + '?month=' + month + '&workDate=' + workDate + '&after=' + after + '&kind=correction');
    expect(api.write).toHaveBeenCalledTimes(1);
  }
});

it('holds if the reviewer changes after dispatch and never reports success or sends the next approval', async () => {
  render(await preview());
  const confirm = selectAll();
  api.write.mockImplementationOnce(async () => {
    api.workspace.mockResolvedValueOnce({ ...workspace, actorId: id(22) });
    return { data: { status: 'confirmed', action: 'approve', version: 22 } };
  });
  fireEvent.click(confirm);
  expect(await screen.findByText(/承認成功0件、未送信2件、結果不明1件/)).toBeTruthy();
  expect(api.write).toHaveBeenCalledTimes(1);
});

it('does not render partial details on a page, scope, or underlying revision change', async () => {
  api.list.mockResolvedValueOnce({ data: page }).mockResolvedValueOnce({ data: page })
    .mockResolvedValueOnce({ data: { ...page, nextCaseId: null } });
  await expect(preview()).rejects.toThrow('not found');
  api.read.mockResolvedValueOnce({ data: { ...revision(id(5)), version: 20 } });
  await expect(preview()).rejects.toThrow('not found');
  api.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, sessionId: id(33) });
  await expect(preview()).rejects.toThrow('not found');
  for (const extra of [{ reason: null }, { canReview: false, heldForReseal: true }, { caseId: id(77) },
    { workerLabel: '別名' }, { scope: { grantVersion: 12, bindingVersion: 13 } }, { proposedSeconds: 123 }]) {
    api.read.mockResolvedValueOnce({ data: { ...revision(id(5)), ...extra } });
    await expect(preview()).rejects.toThrow('not found');
  }
  expect(api.write).not.toHaveBeenCalled();
});

it('does not read details on OFF, ambiguous or injected targets, unauthorized closing returns or over-limit pages', async () => {
  for (const extra of [{ kind: 'initial' }, { kind: ['correction'] }, { after: [after, after] }, { month: '2026-05' },
    { workDate: '' }, { caseId: id(5) }, { returnTo: '//example.invalid' }, { closing: id(10) }, { closingAfter: id(10) }]) {
    await expect(preview({ ...filter, ...extra })).rejects.toThrow('not found');
  }
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
  await expect(preview()).rejects.toThrow('not found');
  expect(api.list).not.toHaveBeenCalled();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  api.list.mockResolvedValue({ data: { ...page, cases: Array.from({ length: 21 }, (_, i) => item(i + 10)) } });
  await expect(preview()).rejects.toThrow('not found');
  expect(api.read).not.toHaveBeenCalled();
});
