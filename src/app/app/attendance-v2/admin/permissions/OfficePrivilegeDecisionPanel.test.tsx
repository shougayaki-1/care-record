// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { OfficePrivilegeDecisionPanel, type OfficePrivilegeDecisionView } from './OfficePrivilegeDecisionPanel';

afterEach(cleanup);

const review = {
  action: 'issue', permission: 'read-office-settings',
  employerLabel: '合成雇用主', officeLabel: '合成北事業所', recipientLabel: '合成担当者',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01', validFrom: '2027-03-01', validUntil: '2027-04-01',
  reviewExpiresAt: '2026-12-31T15:29:15.000Z',
} satisfies OfficePrivilegeDecisionView;

it('displays the exact roles and scope dates separately without adding a nonfunctional submit button', () => {
  render(<OfficePrivilegeDecisionPanel review={review} outcome="review" />);
  expect(screen.getByRole('heading', { name: '事業所の設定閲覧を許可' })).toBeTruthy();
  expect(screen.getByText('事業所の非個人設定の閲覧')).toBeTruthy();
  expect(screen.getByText('権限の対象者')).toBeTruthy();
  const details = screen.getByText('雇用主').closest('dl')!;
  for (const item of [review.employerLabel, review.officeLabel, review.recipientLabel, review.scopeFrom, review.scopeUntil, review.validFrom, review.validUntil]) {
    expect(within(details).getByText(item)).toBeTruthy();
  }
  expect(within(details).getByText(/2027\/01\/01 0:29:15/).getAttribute('datetime')).toBe(review.reviewExpiresAt);
  expect(screen.queryByRole('button')).toBeNull();
});

it('distinguishes managing delegated authority from permission to read settings', () => {
  render(<OfficePrivilegeDecisionPanel review={{ ...review, action: 'revoke-delegation' }}
    outcome="review" actions={<button type="button">専用の再認証へ</button>} />);
  expect(screen.getByRole('heading', { name: '権限管理の委任を失効' })).toBeTruthy();
  expect(screen.getByText('権限管理の担当者')).toBeTruthy();
  expect(screen.queryByText('事業所の非個人設定の閲覧')).toBeNull();
  expect(screen.getByText(/閲覧権限の付与とは別/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '専用の再認証へ' })).toBeTruthy();
});

it.each([
  ['applied', /設定を反映しました/], ['denied', /利用できません/],
  ['held', /最新の確認が揃っていません/], ['unknown', /同じ操作を再実行せず/],
] as const)('hides the previous decision and confirmation after %s', (outcome, message) => {
  render(<OfficePrivilegeDecisionPanel review={review} outcome={outcome} actions={<button type="button">専用の再認証へ</button>} />);
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByText(review.recipientLabel)).toBeNull();
  expect(screen.queryByText(review.officeLabel)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
