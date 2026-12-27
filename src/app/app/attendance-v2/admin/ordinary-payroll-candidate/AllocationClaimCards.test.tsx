// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AllocationClaimCards } from './AllocationClaimCards';

import ClaimsPage from './[caseId]/allocation-values/page';
import { allocationValueReader } from '../allocation-value-policy/allocationValuePorts';

vi.mock('../allocation-value-policy/allocationValuePorts', () => ({
  allocationValueCandidateEnabled: () => true,
  allocationValueReader: { readClaims: vi.fn() },
}));
vi.mock('server-only', () => ({}));
afterEach(cleanup);
const id = (n: number) => '46000000-0000-4000-8000-00000000000' + n;
const listPath = '/app/attendance-v2/admin/ordinary-payroll-candidate/' + id(1) + '/allocation-values';
const tasks = [3, 4].map(n => ({
  claimId: id(n), itemLabel: '合成距離', kind: 'expense' as const, unit: 'distance' as const, workDate: '2026-09-15',
}));
const input = () => screen.getByRole('textbox', { name: /受付照合番号/ });
const links = () => screen.queryAllByRole('link').map(node => node.getAttribute('href'));

it('matches one of two same-day items without routing from input or losing the admitted cursor', () => {
  render(<AllocationClaimCards listPath={listPath} tasks={tasks} currentCursor={id(2)} />);
  const both = tasks.map(task => listPath + '/' + task.claimId + '?returnAfter=' + id(2));
  expect(links()).toEqual(both);
  for (const value of [id(3).slice(0, -1), id(5), id(4) + '?extra', id(3) + ' ']) {
    fireEvent.change(input(), { target: { value } });
    expect(links()).toEqual([]);
    expect(screen.getByRole('status').textContent).toContain('このページに一致する候補はありません');
  }
  fireEvent.change(input(), { target: { value: id(4) } });
  expect(links()).toEqual([both[1]]);
  expect(screen.queryByText(id(3))).toBeNull();
  expect(input().closest('form')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '絞り込みを解除' }));
  expect(links()).toEqual(both);
  expect(document.activeElement).toBe(input());
});

it('clears the lookup on a fresh authorized read even for the same page and receipt IDs', async () => {
  const read = vi.mocked(allocationValueReader.readClaims);
  read.mockResolvedValue({ closeCaseId: id(1), workspace: 'synthetic', tasks, periodFrom: '2026-09-01', periodUntil: '2026-10-01', nextCursor: null, deadline: Date.now() + 60000 });
  const open = () => ClaimsPage({ params: Promise.resolve({ caseId: id(1) }), searchParams: Promise.resolve({ after: id(2) }) });
  const { rerender } = render(await open());
  fireEvent.change(input(), { target: { value: id(4) } });
  expect(links().filter(link => link?.includes('returnAfter'))).toHaveLength(1);
  expect(read).toHaveBeenCalledExactlyOnceWith(id(1), id(2));
  rerender(await open());
  expect((input() as HTMLInputElement).value).toBe('');
  expect(links().filter(link => link?.includes('returnAfter'))).toHaveLength(2);
  expect(read).toHaveBeenCalledTimes(2);
});
