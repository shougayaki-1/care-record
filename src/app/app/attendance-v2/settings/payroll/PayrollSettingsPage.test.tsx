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
const rate = (id: string, contractId: string, baseYen: string, effectiveUntil: string | null = null) => ({
  id, contractId, from: '2027-01-01', until: null, effectiveUntil, active: true, at: '2027-01-01T09:00:00Z',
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

it('matches the exact payroll period instead of a later rate on the same contract', async () => {
  const future = { ...rate('future', contract, '1800'), from: '2027-02-01' };
  const period = [person, contract, '2027-01-01', '2027-02-01'].join('/');
  state.params = new URLSearchParams({ payrollRow: period, payrollMonth: '2027-01', payrollStaff: 'all', payrollPage: '4' });
  state.read.mockResolvedValue(snapshot([future, rate('selected', contract, '1600', '2027-02-01')]));
  render(page({ staff: person, month: '2027-01', contract }));
  expect(await screen.findByDisplayValue('1600')).toBeTruthy();
  expect(screen.queryByDisplayValue('1800')).toBeNull();
  const back = new URL(screen.getByRole('link', { name: '給与一覧へ' }).getAttribute('href')!, 'https://example.invalid');
  expect(back.searchParams.get('payrollRow')).toBe(period);
  expect(back.searchParams.get('payrollPage')).toBe('4');
});

it.each(['invalid', '60000000-0000-4000-8000-000000000009'])('rejects a malformed or conflicting payroll target (%s)', async rowPerson => {
  state.params = new URLSearchParams({ payrollRow: [rowPerson, contract, '2027-01-01', '2027-02-01'].join('/'), payrollMonth: '2027-01' });
  render(page({ staff: person, month: '2027-01', contract }));
  expect(await screen.findByText(/指定した契約と適用期間/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '給与条件を保存' })).toBeNull();
});

it('holds a lost response for a canonical read without retrying or opening another version', async () => {
  state.read.mockResolvedValueOnce(snapshot([second])).mockResolvedValue(snapshot([rate('replacement', contract, '1700')]));
  state.save.mockRejectedValue(new Error('synthetic private diagnostic'));
  render(page({ staff: person, embedded: true }));
  fireEvent.change(await screen.findByDisplayValue('1600'), { target: { value: '1700' } });
  fireEvent.change(screen.getByLabelText(/変更理由/), { target: { value: '合成改定' } });
  fireEvent.click(screen.getByRole('button', { name: '給与条件を保存' }));
  expect(await screen.findByText(/操作の結果を確認できません/)).toBeTruthy();
  expect(await screen.findByText(/指定した契約と適用期間/)).toBeTruthy();
  expect(state.read).toHaveBeenCalledTimes(2);
  expect(state.save).toHaveBeenCalledOnce();
  expect(screen.queryByDisplayValue('1700')).toBeNull();
  expect(screen.queryByText(/synthetic private diagnostic/)).toBeNull();
});
