// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InitialSetupCaseConfirm, type InitialSetupConfirmAction } from './InitialSetupCaseConfirm';
import { InitialSetupCaseView, type InitialSetupCaseSummary } from './InitialSetupCaseView';

afterEach(cleanup);

const summary = {
  kind: 'identity', stage: 'review', employerLabel: '合成雇用主', officeLabel: '合成事業所',
  subjectLabel: '合成確認対象', effectivePeriod: { from: '2027-01-01', until: '2027-04-01' },
  deadlineAt: '2026-12-31T15:29:15.000Z',
} satisfies InitialSetupCaseSummary;

it('renders an isolated, review-only view without any regular navigation or action', () => {
  render(<InitialSetupCaseView outcome="ready" summary={summary} />);
  expect(screen.getByRole('main')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '勤怠V2の初期設定' })).toBeTruthy();
  expect(screen.getByText(/登録担当者とは別の人/)).toBeTruthy();
  expect(screen.getByText(summary.subjectLabel)).toBeTruthy();
  expect(screen.getByText(/2027\/01\/01 0:29:15/).getAttribute('datetime')).toBe(summary.deadlineAt);
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByLabelText(/^現在のパスワード/)).toBeNull();
  expect(document.body.textContent).not.toMatch(/給与|MCP|マイ勤怠|月次確定/);
});

it.each(['held', 'denied', 'unknown'] as const)('never shows a stale case or action when %s', outcome => {
  render(<InitialSetupCaseView outcome={outcome} summary={summary} action={<button type="button">続ける</button>} />);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByText(summary.subjectLabel)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  ['review', 'confirmed', '本人確認して確認結果を記録', /まだ初期登録は行っていません/, 'confirm-setup-review'],
  ['register', 'registered', '本人確認して初期設定を登録', /これだけで運用は開始しません/, 'register-setup-case'],
] as const)('only sends a human action for the fixed %s stage', async (stage, result, buttonName, message, submitValue) => {
  const confirmAction = vi.fn<InitialSetupConfirmAction>().mockResolvedValue(result);
  render(<InitialSetupCaseConfirm summary={{ ...summary, stage }} confirmAction={confirmAction} />);
  expect(confirmAction).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/^現在のパスワード/), { target: { value: 'example' } });
  fireEvent.submit(screen.getByRole('button', { name: buttonName }).closest('form')!);
  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(message));
  expect(confirmAction).toHaveBeenCalledTimes(1);
  expect([...confirmAction.mock.calls[0][1].keys()]).toEqual(['confirm', 'password']);
  expect(confirmAction.mock.calls[0][1].get('confirm')).toBe(submitValue);
  expect(screen.queryByText(summary.subjectLabel)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('treats a browser transport failure as unknown rather than resending or claiming approval', async () => {
  const confirmAction = vi.fn<InitialSetupConfirmAction>().mockRejectedValue(new Error('synthetic transport failure'));
  render(<InitialSetupCaseConfirm summary={summary} confirmAction={confirmAction} />);
  fireEvent.submit(screen.getByRole('button').closest('form')!);
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/同じ操作を再送せず/));
  expect(confirmAction).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(summary.subjectLabel)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
