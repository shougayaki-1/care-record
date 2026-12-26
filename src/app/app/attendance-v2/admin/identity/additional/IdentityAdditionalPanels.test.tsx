// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { IdentityStagePanel } from './IdentityAdditionalPanels';
import type { StageReceipt, View } from './additionalIdentityWeb';

afterEach(cleanup);

it.each([
  ['sign', '雇用主側の署名', '独立確認と本人情報への反映は別の操作です。'],
  ['review', '独立確認', '本人情報の反映は、別の担当者が行います。'],
] as const)('reads only the pinned %s after losing the write response', async (stage, label, handoff) => {
  const view: View = { stage, state: 'ready', operation: 'register', legacyStaffDisplay: '合成職員',
    effectiveFrom: '2099-01-01', effectiveUntil: '2099-01-31' };
  const write = vi.fn().mockRejectedValue(new Error('lost'));
  const read = vi.fn<() => Promise<StageReceipt>>().mockRejectedValueOnce(new Error('lost')).mockResolvedValue('recorded');
  render(<IdentityStagePanel view={view} confirmAction={write} readReceiptAction={read} />);
  const privateFields = /合成職員|2099-01-01|2099-01-31|新しい本人紐付けの候補/;
  expect(screen.getAllByText(privateFields)).toHaveLength(4);
  fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: '合成専用' } });
  fireEvent.click(screen.getByRole('button', { name: '本人確認して' + label + 'を記録' }));
  const check = await screen.findByRole('button', { name: label + 'の記録状況を確認' });
  expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(screen.queryAllByText(privateFields)).toHaveLength(0);
  fireEvent.click(check);
  await screen.findByText(/未記録とは限りません/);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryAllByText(privateFields)).toHaveLength(0);
  fireEvent.click(check);
  expect((await screen.findByRole('status')).textContent).toContain(handoff);
  expect(screen.getByRole('status').textContent).toContain('今回の操作で記録されたかは確認できません');
  expect(screen.queryByRole('button')).toBeNull();
  expect(write).toHaveBeenCalledTimes(1);
  expect(read.mock.calls).toEqual([[], []]);
});
