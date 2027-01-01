// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { PayrollSettingsPage } from './PayrollSettingsPage';

const state = vi.hoisted(() => ({
  params: new URLSearchParams(), read: vi.fn(), save: vi.fn(), org: 'office',
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => state.params }));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: state.org }, userId: 'actor', status: 'ready' }),
}));
vi.mock('@/app/actions/normalPayroll', () => ({ getPayrollTerms: state.read, savePayrollTerms: state.save }));
const person = '60000000-0000-4000-8000-000000000001';
const contract = '60000000-0000-4000-8000-000000000002';
const rate = (id: string, contractId: string, baseYen: string) => ({
  id, contractId, from: '2027-01-01', until: null, effectiveUntil: null, active: true, at: '2027-01-01T09:00:00Z',
  policy: {
    source: 'internal', unit: 'hour', closingDay: 0, shortMonth: 'hold', partial: 'hold', leave: 'hold',
    rounding: 'none', items: [], premiumBps: [null, null, null, null], baseYen,
  },
});
const first = rate('other', 'other-contract', '1900');
const second = rate('selected', contract, '1600');
function snapshot(terms = [first, second], id = person) {
  return { ok: true, data: { enabled: true, staff: [{ staffId: id, name: '合成職員', employerKnown: true, terms }] } };
}
const page = (props: Parameters<typeof PayrollSettingsPage>[0]) =>
  <ThemeProvider theme={theme}><PayrollSettingsPage {...props} /></ThemeProvider>;

beforeEach(() => {
  vi.resetAllMocks();
  state.org = 'office';
  state.params = new URLSearchParams();
  state.read.mockResolvedValue(snapshot());
});
afterEach(cleanup);

it.each(['removed', ''])('never opens the first active contract instead of an invalid explicit one (%s)', async id => {
  render(page({ staff: person, contract: id }));
  expect(await screen.findByText(/指定した契約と適用期間/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '給与条件を保存' })).toBeNull();
  expect(screen.queryByText(/1900円/)).toBeNull();
  expect(state.save).not.toHaveBeenCalled();
});

it('does not restore another person after switching offices, even if only one candidate remains', async () => {
  const view = render(page({ staff: person, embedded: true }));
  expect(await screen.findByDisplayValue('1900')).toBeTruthy();
  state.read.mockResolvedValue(snapshot([second], 'other'));
  state.org = 'other-office';
  view.rerender(page({ staff: person, embedded: true }));
  expect(screen.queryByDisplayValue('1900')).toBeNull();
  expect(await screen.findByText(/指定した職員の給与条件/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '給与条件を保存' })).toBeNull();
});

it('requires a choice if the initially shown version has changed on reload', async () => {
  render(page({ staff: person, contract }));
  expect(await screen.findByDisplayValue('1600')).toBeTruthy();
  state.read.mockResolvedValue(snapshot([first, rate('replacement', contract, '2100')]));
  fireEvent.focus(window);
  await screen.findByText(/指定した契約と適用期間/);
  expect(screen.queryByDisplayValue('2100')).toBeNull();
});

it.each([true, false])('edits and reads back the same rate and previous version (staff detail=%s)', async embedded => {
  state.read.mockResolvedValueOnce(snapshot([second, first])).mockResolvedValue(snapshot([rate('revision', contract, '1700'), first]));
  state.save.mockResolvedValue({ ok: true, data: { status: 'recorded', id: 'revision' } });
  render(page({ staff: person, embedded, contract: embedded ? undefined : contract }));
  const amount = await screen.findByDisplayValue('1600');
  fireEvent.change(amount, { target: { value: '1700' } });
  fireEvent.change(screen.getByLabelText(/変更理由/), { target: { value: '合成改定' } });
  fireEvent.click(screen.getByRole('button', { name: '給与条件を保存' }));
  await waitFor(() => expect(state.save).toHaveBeenCalledExactlyOnceWith('office', expect.objectContaining({
    staffId: person, contractId: contract, previous: 'selected', from: '2027-01-01',
    policy: expect.objectContaining({ baseYen: '1700' }),
  })));
  await screen.findByText('給与条件を保存しました。');
  expect(state.read).toHaveBeenCalledTimes(2);
  expect(screen.getByDisplayValue('1700')).toBeTruthy();
});
