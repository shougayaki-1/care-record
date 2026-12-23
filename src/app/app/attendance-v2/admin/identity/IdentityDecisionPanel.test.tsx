// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { IdentityDecisionPanel, type IdentityDecisionOutcome, type IdentityDecisionView } from './IdentityDecisionPanel';

afterEach(cleanup);

const decision = {
  operation: 'register', legacyStaffDisplay: '合成 太郎（北事業所）',
  effectiveFrom: '2027-01-01', effectiveUntil: '2027-04-01',
} satisfies IdentityDecisionView;

it('shows the approved person and the exact half-open JST period for confirmation', () => {
  const applyAction = vi.fn<() => Promise<IdentityDecisionOutcome>>();
  render(<IdentityDecisionPanel decision={decision} applyAction={applyAction} />);
  expect(screen.getByRole('heading', { name: '勤怠V2の本人・配属設定' })).toBeTruthy();
  expect(screen.getByText(decision.legacyStaffDisplay)).toBeTruthy();
  expect(screen.getByText(decision.effectiveFrom).getAttribute('datetime')).toBe(decision.effectiveFrom);
  expect(screen.getByText(decision.effectiveUntil).getAttribute('datetime')).toBe(decision.effectiveUntil);
  expect(screen.getByText(/の前日まで/)).toBeTruthy();
  expect(screen.getByLabelText(/^現在のパスワード/)).toBeTruthy();
  expect(screen.queryByLabelText('職員ID')).toBeNull();
  expect(applyAction).not.toHaveBeenCalled();
});

it('keeps the label for a rebind separate and does not invent an end date', () => {
  const applyAction = vi.fn<() => Promise<IdentityDecisionOutcome>>();
  render(<IdentityDecisionPanel decision={{ ...decision, operation: 'rebind', effectiveUntil: null }} applyAction={applyAction} />);
  expect(screen.getByRole('heading', { name: '勤怠V2の本人紐付けを変更' })).toBeTruthy();
  expect(screen.getByText(/終了日なし/)).toBeTruthy();
});

it.each([
  ['applied', /本人紐付けを反映しました/],
  ['unavailable', /この操作は利用できません/],
  ['unknown', /同じ操作を再実行せず/],
] as const)('hides the old decision and prevents repeating after %s', async (result, message) => {
  const applyAction = vi.fn(async () => result);
  render(<IdentityDecisionPanel decision={decision} applyAction={applyAction} />);
  const button = screen.getByRole('button', { name: '本人確認して本人紐付けを反映' });
  fireEvent.submit(button.closest('form')!);
  await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
  expect(screen.queryByText(decision.legacyStaffDisplay)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(applyAction).toHaveBeenCalledTimes(1);
});


it('hides both password and submit when a scope-bound reauthentication method is not available', () => {
  render(<IdentityDecisionPanel decision={decision} />);
  expect(screen.getByText(/内容の確認のみ/)).toBeTruthy();
  expect(screen.queryByLabelText('現在のパスワード')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});


it('holds an unconfirmed browser transport failure without retrying', async () => {
  const applyAction = vi.fn<() => Promise<IdentityDecisionOutcome>>().mockRejectedValue(new Error('synthetic transport failure'));
  render(<IdentityDecisionPanel decision={decision} applyAction={applyAction} />);
  const button = screen.getByRole('button', { name: '本人確認して本人紐付けを反映' });
  fireEvent.submit(button.closest('form')!);
  await waitFor(() => expect(screen.getByText(/同じ操作を再実行せず/)).toBeTruthy());
  expect(screen.queryByText(decision.legacyStaffDisplay)).toBeNull();
  expect(applyAction).toHaveBeenCalledTimes(1);
});
