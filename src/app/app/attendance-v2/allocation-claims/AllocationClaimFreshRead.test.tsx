// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DetailPage from './[caseId]/page';

const id = 'a0000000-0000-4000-8000-000000000001';
const submit = vi.fn(async () => ({ status: 'unknown' }));
vi.mock('./allocationClaimPorts', () => ({
  allocationClaimEnabled: () => true,
  allocationClaimReader: {
    load: async () => ({
      pin: {}, returnAfter: '90000000-0000-4000-8000-000000000001',
      view: { caseId: id, stage: 'submit', workerLabel: '合成職員', workDate: '2026-06-20',
        periodFrom: '2026-06-01', periodUntil: '2026-07-01', itemLabel: '合成距離', kind: 'expense',
        unit: 'distance', replacesPrior: false, operand: null, canAct: true },
    }),
    submit: () => submit(),
  },
}));
afterEach(() => {
  cleanup();
  submit.mockClear();
  window.history.replaceState(null, '', '/');
});

it.each(['', '#claims-submit'])('clears quantity, receipt, password and result on fresh read with phase "%s"', async hash => {
  window.history.replaceState(null, '', '/' + hash);
  const open = () => DetailPage({ params: Promise.resolve({ caseId: id }) });
  const { rerender } = render(await open());
  const fields = () => [/確認する距離/, /保護原本に付された受付照合番号/, /現在のパスワード/]
    .map(label => screen.getByLabelText<HTMLInputElement>(label));
  const fill = () => fields().forEach((field, index) =>
    fireEvent.change(field, { target: { value: ['1.001', id, 'synthetic'][index] } }));
  fill();
  expect(screen.getByText(/提出前の確認/)).toBeTruthy();
  rerender(await open());
  expect(fields().map(input => input.value)).toEqual(['', '', '']);
  fill();
  fireEvent.click(screen.getByRole('button', { name: '本人確認して提出' }));
  await screen.findByText(/同じ操作を再送せず/);
  const root = '/app/attendance-v2/allocation-claims';
  const query = '?after=90000000-0000-4000-8000-000000000001' + hash;
  expect(screen.getByRole('link', { name: '担当一覧へ戻る' }).getAttribute('href')).toBe(root + query);
  expect(screen.getByRole('link', { name: '同じ受付の最新状態を読み戻す' }).getAttribute('href')).toBe(root + '/' + id + query);
  expect(screen.getByRole('link', { name: '担当一覧の最初に戻る' }).getAttribute('href')).toBe(root + hash);
  rerender(await open());
  expect(screen.queryByText(/同じ操作を再送せず/)).toBeNull();
  expect(fields().map(input => input.value)).toEqual(['', '', '']);
  expect(submit).toHaveBeenCalledOnce();
});
