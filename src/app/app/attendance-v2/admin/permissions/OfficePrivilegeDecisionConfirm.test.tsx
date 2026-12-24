// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficePrivilegeDecisionConfirm, type ConfirmOfficePrivilegeAction } from './OfficePrivilegeDecisionConfirm';
import type { OfficePrivilegeDecisionView } from './OfficePrivilegeDecisionPanel';

afterEach(cleanup);

const review = {
  action: 'issue', permission: 'read-office-settings',
  employerLabel: '合成雇用主', officeLabel: '合成北事業所', recipientLabel: '合成担当者',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01', validFrom: '2027-03-01', validUntil: '2027-04-01',
  reviewExpiresAt: '2026-12-31T15:29:15.000Z',
} satisfies OfficePrivilegeDecisionView;

it('confirms only by explicit password form submission, then removes the form and prior review', async () => {
  const confirmAction = vi.fn<ConfirmOfficePrivilegeAction>().mockResolvedValue('applied');
  render(<OfficePrivilegeDecisionConfirm review={review} confirmAction={confirmAction} />);
  const field = screen.getByLabelText(/^現在のパスワード/);
  expect(field.getAttribute('type')).toBe('password');
  expect(field.getAttribute('autocomplete')).toBe('current-password');
  expect(confirmAction).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: 'example' } });
  const button = screen.getByRole('button', { name: '本人確認して専用権限の設定を反映' });
  fireEvent.submit(button.closest('form')!);
  await waitFor(() => expect(screen.getByText(/確認した設定を反映しました/)).toBeTruthy());
  expect(confirmAction).toHaveBeenCalledTimes(1);
  const submitted = confirmAction.mock.calls[0][1];
  expect([...submitted.keys()]).toEqual(['confirm', 'password']);
  expect(submitted.get('confirm')).toBe('apply-office-privilege');
  expect(screen.queryByText(review.recipientLabel)).toBeNull();
  expect(screen.queryByLabelText(/^現在のパスワード/)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('holds a browser transport failure without retrying', async () => {
  const confirmAction = vi.fn<ConfirmOfficePrivilegeAction>().mockRejectedValue(new Error('synthetic transport failure'));
  render(<OfficePrivilegeDecisionConfirm review={review} confirmAction={confirmAction} />);
  fireEvent.submit(screen.getByRole('button').closest('form')!);
  await waitFor(() => expect(screen.getByText(/同じ操作を再実行せず/)).toBeTruthy());
  expect(screen.queryByText(review.recipientLabel)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(confirmAction).toHaveBeenCalledTimes(1);
});
