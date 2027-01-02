// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { PayrollTerm } from '@/features/attendance/payroll/schema';
import { PayrollSettingsPage } from './PayrollSettingsPage';

const state = vi.hoisted(() => ({
  params: new URLSearchParams(), read: vi.fn(), register: vi.fn(), save: vi.fn(), org: 'office', role:'owner',
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => state.params }));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: state.org, role:state.role }, userId: 'actor', status: 'ready' }),
}));
vi.mock('@/app/actions/normalPayroll', () => ({ getPayrollTerms: state.read, getPayrollRegister: state.register, savePayrollTerms: state.save }));
const person = '60000000-0000-4000-8000-000000000001';
const contract = '60000000-0000-4000-8000-000000000002';
const rate = (id: string, contractId: string, baseYen: string, effectiveUntil: string | null = null): PayrollTerm => ({
  id, contractId, from: '2027-01-01', until: null, effectiveUntil, active: true, at: '2027-01-01T09:00:00Z', reason: null,
  policy: {
    source: 'internal', unit: 'hour', closingDay: 0, shortMonth: 'hold', partial: 'hold', leave: 'hold',
    rounding: 'none', items: [], premiumBps: [null, null, null, null], baseYen,
    visitYen: null, internalYen: null, supplementYen: null, premiumBasisYen: null, leaveYen: null,
  },
});
const row = { staffId: person, contractId: contract, periodStart: '2027-01-01', periodEnd: '2027-02-01', canManage: true };
const period = [person, contract, row.periodStart, row.periodEnd].join('/');
const statement = '60000000-0000-4000-8000-000000000003';
function register(...rows: object[]) {
  return { ok: true, data: { enabled: true, rows } };
}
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
  state.role = 'owner';
  state.params = new URLSearchParams();
  state.read.mockResolvedValue(snapshot());
  state.register.mockResolvedValue(register(row));
});
afterEach(cleanup);

it.each(['removed', ''])('never opens the first active contract instead of an invalid explicit one (%s)', async id => {
  render(page({ staff: person, contract: id }));
  expect(await screen.findByText(/指定した契約と適用期間/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '給与条件を保存' })).toBeNull();
  expect(screen.queryByText(/1900円/)).toBeNull();
  expect(state.save).not.toHaveBeenCalled();
});

it('selects the exact active version from a candidate handoff and never substitutes a different contract version', async () => {
  const version='60000000-0000-4000-8000-000000000011';
  const current=rate(version,contract,'1600');
  state.read.mockResolvedValue(snapshot([rate(statement,contract,'1900'),current]));
  state.params=new URLSearchParams({payrollTerm:version});
  const view=render(page({staff:person,contract}));
  expect(await screen.findByDisplayValue('1600')).toBeTruthy();
  state.params=new URLSearchParams({payrollTerm:'60000000-0000-4000-8000-000000000099'});
  view.rerender(page({staff:person,contract}));
  expect(await screen.findByText(/指定した契約と適用期間/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'給与条件を保存'})).toBeNull();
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

it('keeps the implicit staff ID when the only manageable employee changes on refresh', async () => {
  state.read.mockResolvedValueOnce(snapshot([second])).mockResolvedValue(snapshot([first], 'other'));
  render(page({}));
  await screen.findByDisplayValue('1600');
  fireEvent.focus(window);
  await screen.findByText(/指定した職員の給与条件/);
  expect(screen.queryByDisplayValue('1900')).toBeNull();
  expect(screen.queryByRole('button', { name: '給与条件を保存' })).toBeNull();
  expect(state.register).not.toHaveBeenCalled();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '職員' }));
  fireEvent.click(await screen.findByRole('option', { name: '合成職員' }));
  expect(await screen.findByDisplayValue('1900')).toBeTruthy();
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
  if (!embedded) state.params = new URLSearchParams({ payrollRow: period, payrollMonth: '2027-01' });
  render(page({ staff: person, embedded, month: '2027-01', contract: embedded ? undefined : contract }));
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
  expect(state.register).toHaveBeenCalledTimes(embedded ? 0 : 2);
});

it.each(['row', 'filtered', 'month'])('matches the exact payroll period instead of a later rate on the same contract (%s)', async link => {
  const future = { ...rate('future', contract, '1800'), from: '2027-02-01' };
  state.params = new URLSearchParams({ payrollMonth: '2027-01', payrollStaff: 'all', payrollPage: '4' });
  if (link === 'row') state.params.set('payrollRow', period);
  if (link === 'filtered') state.params.set('payrollPeriod', '2027-01-01_2027-02-01');
  state.read.mockResolvedValue(snapshot([future, rate('selected', contract, '1600', '2027-02-01')]));
  render(page({ staff: person, month: '2027-01', contract }));
  expect(await screen.findByDisplayValue('1600')).toBeTruthy();
  expect(screen.queryByDisplayValue('1800')).toBeNull();
  const back = new URL(screen.getByRole('link', { name: '給与一覧へ' }).getAttribute('href')!, 'https://example.invalid');
  expect(back.searchParams.get('payrollRow')).toBe(period);
  expect(back.searchParams.get('payrollPeriod')).toBe(state.params.get('payrollPeriod'));
  expect(back.searchParams.get('payrollPage')).toBe('4');
  expect(state.register).toHaveBeenCalledExactlyOnceWith('office', '2027-01');
  state.read.mockResolvedValue(snapshot([future]));
  fireEvent.focus(window);
  await screen.findByText(/指定した契約と適用期間/);
  expect(screen.queryByDisplayValue('1800')).toBeNull();
});

it('does not choose February when an old January link opens after its rate has been removed', async () => {
  state.params = new URLSearchParams({ payrollMonth: '2027-01', payrollStaff: 'all', payrollPeriod: '2027-01-01_2027-02-01' });
  state.read.mockResolvedValue(snapshot([{ ...first, from: '2027-02-01', contractId: contract }]));
  render(page({ staff: person, month: '2027-01', contract }));
  await screen.findByText(/指定した契約と適用期間/);
  expect(screen.queryByDisplayValue('1900')).toBeNull();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '契約と適用期間' }));
  fireEvent.click(await screen.findByRole('option', { name: /2027-02-01/ }));
  expect(await screen.findByDisplayValue('1900')).toBeTruthy();
});

it('keeps checking the original row after a held save and does not retry', async () => {
  state.params = new URLSearchParams({ payrollMonth: '2027-01', payrollRow: period });
  state.register.mockResolvedValueOnce(register(row)).mockResolvedValue(register());
  state.save.mockResolvedValue({ ok: true, data: { status: 'held', reason: 'stale' } });
  render(page({ staff: person, month: '2027-01', contract }));
  await screen.findByDisplayValue('1600');
  fireEvent.change(screen.getByLabelText(/変更理由/), { target: { value: '合成改定' } });
  fireEvent.click(screen.getByRole('button', { name: '給与条件を保存' }));
  await screen.findByText(/指定した契約と適用期間/);
  expect(state.save).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '給与条件を保存' })).toBeNull();
});

it.each(['row', 'filtered'])('rejects an overlapping period after the closing day changes (%s)', async link => {
  state.params = new URLSearchParams({ payrollMonth: '2027-01' });
  if (link === 'row') state.params.set('payrollRow', period);
  else state.params.set('payrollPeriod', '2027-01-01_2027-02-01');
  state.read.mockResolvedValue(snapshot([{ ...second, policy: { ...second.policy, closingDay: 15 } }]));
  state.register.mockResolvedValue(register({ ...row, periodStart: '2026-12-16', periodEnd: '2027-01-16' }));
  render(page({ staff: person, month: '2027-01', contract }));
  await screen.findByText(/指定した契約と適用期間/);
  expect(screen.queryByDisplayValue('1600')).toBeNull();
  expect(screen.queryByRole('button', { name: '給与条件を保存' })).toBeNull();
});

it.each([true, false])('requires the same statement on refresh, including an initially unconfirmed row (%s)', async confirmed => {
  state.params = new URLSearchParams({ payrollMonth: '2027-01', payrollRow: period });
  if (confirmed) state.params.set('payrollStatement', statement);
  state.register.mockResolvedValueOnce(register({ ...row, statementId: confirmed ? statement : null }))
    .mockResolvedValue(register({ ...row, statementId: '60000000-0000-4000-8000-000000000004' }));
  render(page({ staff: person, month: '2027-01', contract }));
  await screen.findByDisplayValue('1600');
  fireEvent.focus(window);
  await screen.findByText(/指定した契約と適用期間/);
  expect(screen.queryByDisplayValue('1600')).toBeNull();
  expect(state.save).not.toHaveBeenCalled();
});

it('opens an unconfigured row for entry, without selecting another contract', async () => {
  state.params = new URLSearchParams({ payrollMonth: '2027-01', payrollRow: person + '///' });
  state.register.mockResolvedValue(register({ staffId: person, canManage: true, reason: 'terms' }));
  state.read.mockResolvedValue(snapshot([]));
  render(page({ staff: person, month: '2027-01' }));
  expect(await screen.findByRole('button', { name: '給与条件を保存' })).toBeTruthy();
  expect(screen.queryByText(/指定した契約と適用期間/)).toBeNull();
});

it.each(['invalid', '60000000-0000-4000-8000-000000000009'])('rejects a malformed or conflicting payroll target (%s)', async rowPerson => {
  state.params = new URLSearchParams({ payrollRow: [rowPerson, contract, '2027-01-01', '2027-02-01'].join('/'), payrollMonth: '2027-01' });
  render(page({ staff: person, month: '2027-01', contract }));
  expect(await screen.findByText(/指定した契約と適用期間/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '給与条件を保存' })).toBeNull();
  expect(state.register).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: '給与一覧へ' }).getAttribute('href')).not.toContain('payrollRow=');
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

it('selects an authorized staff from the settings workspace without an extra dropdown or register lookup', async () => {
  const other = '60000000-0000-4000-8000-000000000099';
  state.read.mockResolvedValue({ ok: true, data: { enabled: true, staff: [
    { staffId: person, name: '合成職員甲', employerKnown: true, terms: [second] },
    { staffId: other, name: '合成職員乙', employerKnown: true, terms: [first] },
  ] } });
  render(page({ inSettings: true }));
  await screen.findByRole('button', { name: '合成職員甲' });
  fireEvent.change(screen.getByLabelText('職員名で検索'), { target: { value: '乙' } });
  expect(screen.queryByRole('button', { name: '合成職員甲' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '合成職員乙' }));
  await screen.findByDisplayValue('1900');
  expect(screen.queryByRole('combobox', { name: '職員' })).toBeNull();
  expect(state.register).not.toHaveBeenCalled();
  expect(state.save).not.toHaveBeenCalled();
});

it.each(['owner','member'])('surfaces an unconfirmed employer without assuming a historical contract is invalid (%s)', async role => {
  state.role=role;
  state.params=new URLSearchParams({payrollMonth:'2027-01',payrollRow:period,payrollPage:'3'});
  const result=snapshot([second]);
  result.data.staff[0].employerKnown=false;
  state.read.mockResolvedValue(result);
  render(page({staff:person,contract,month:'2027-01',inSettings:true}));
  expect(await screen.findByText(/現在の雇用主を確認できません/)).toBeTruthy();
  expect(await screen.findByDisplayValue('1600')).toBeTruthy();
  const link=screen.queryByRole('link',{name:'雇用主を確認'});
  if(role==='owner') {
    const url=new URL(link!.getAttribute('href')!, 'https://care-record.invalid');
    expect(url.pathname).toBe('/app/attendance-v2/settings');
    expect(url.searchParams.get('settingsPane')).toBe('office');
    expect(url.searchParams.get('payrollRow')).toBe(period);
    expect(url.searchParams.get('payrollPage')).toBe('3');
  } else {
    expect(link).toBeNull();
    expect(screen.getByText(/事業所オーナーに雇用主の確認を依頼/)).toBeTruthy();
  }
  expect(state.save).not.toHaveBeenCalled();
});

async function chooseCondition(name: string, value: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name }));
  fireEvent.click(await screen.findByRole('option', { name: value }));
}

function disclosure(name: string) {
  return document.querySelector<HTMLDetailsElement>('summary[aria-label="' + name + '"]')!.parentElement as HTMLDetailsElement;
}

it('only expands a verified missing condition, preserving all other saved fields even when closed', async () => {
  state.params = new URLSearchParams({ payrollMonth: '2027-01', payrollRow: period });
  state.register.mockResolvedValue(register({ ...row, reason: 'premium' }));
  const configured: PayrollTerm = { ...second, policy: { ...second.policy,
    premiumBps: [2500, 5000, 3500, 2500], premiumBasisYen: '1800', partial: 'actual', leave: 'hold',
    items: [{ label: '合成手当', kind: 'allowance', unit: 'day', rateYen: '300' }],
  } };
  state.read.mockResolvedValue(snapshot([configured]));
  state.save.mockResolvedValue({ ok: true, data: { status: 'unchanged', id: configured.id } });
  render(page({ staff: person, contract, month: '2027-01', inSettings: true }));
  expect(await screen.findByText(/実績に該当する割増率と割増基礎時給/)).toBeTruthy();
  expect(disclosure('割増').open).toBe(true);
  expect(disclosure('手当・経費').open).toBe(false);
  expect(disclosure('途中入退職').open).toBe(false);
  fireEvent.change(screen.getByLabelText(/変更理由/), { target: { value: '合成条件の確認' } });
  fireEvent.click(screen.getByRole('button', { name: '給与条件を保存' }));
  await waitFor(() => expect(state.save).toHaveBeenCalledWith('office', expect.objectContaining({
    staffId: person, contractId: contract, previous: configured.id,
    policy: expect.objectContaining({
      premiumBps: [2500, 5000, 3500, 2500], premiumBasisYen: '1800', partial: 'actual', leave: 'hold',
      items: configured.policy.items,
    }),
  })));
});

it.each([true, false])('returns an initially unregistered row to the current authorised target after confirmed save (one=%s)', async unique => {
  const savedTerm = rate('saved-term', contract, '1200');
  state.params = new URLSearchParams({ payrollMonth: '2027-01', payrollRow: person + '///', payrollStaff: 'all' });
  state.register.mockResolvedValueOnce(register({ staffId: person, canManage: true, reason: 'terms' }))
    .mockResolvedValue(unique ? register(row) : register(row, {
      ...row, periodStart: '2026-12-16', periodEnd: '2027-01-16',
    }));
  state.read.mockResolvedValueOnce(snapshot([])).mockResolvedValue(snapshot([savedTerm]));
  state.save.mockResolvedValue({ ok: true, data: { status: 'recorded', id: savedTerm.id } });
  render(page({ staff: person, month: '2027-01', inSettings: true }));
  await screen.findByText(/期間未設定・未計算/);
  fireEvent.change(screen.getByLabelText(/適用開始日/), { target: { value: '2027-01-01' } });
  await chooseCondition('給与の計算方法', 'CareRecordで算定');
  await chooseCondition('締日', '月末');
  await chooseCondition('給与区分', '時給');
  fireEvent.change(screen.getByLabelText(/^時給（円）/), { target: { value: '1200' } });
  fireEvent.click(screen.getByRole('button', { name: '給与条件を保存' }));
  await screen.findByText('給与条件を保存しました。');
  await waitFor(() => expect(state.register).toHaveBeenCalledTimes(2));
  await waitFor(() => {
    const destination = new URL(screen.getByRole('link', { name: '給与一覧へ' }).getAttribute('href')!, 'https://example.invalid');
    expect(destination.searchParams.get('payrollMonth')).toBe('2027-01');
    expect(destination.searchParams.get('payrollStaff')).toBe(person);
    expect(destination.searchParams.get('payrollRow')).toBe(unique ? period : null);
    expect(destination.searchParams.get('payrollPeriod')).toBe(unique ? '2027-01-01_2027-02-01' : null);
  });
  expect(state.save).toHaveBeenCalledOnce();
});

it.each(['unique', 'multiple-rows', 'different-contract', 'different-start', 'new-start', 'multiple-terms', 'read-only'] as const)(
  'returns a corrected initially unregistered row only after an exact canonical read (%s)', async scenario => {
    const savedTerm = rate('saved-term', contract, '1200');
    const revision = rate('revision', contract, '1300');
    const otherContract = '60000000-0000-4000-8000-000000000004';
    const correctedTerm = scenario === 'different-contract' ? { ...revision, contractId: otherContract }
      : scenario === 'different-start' || scenario === 'new-start' ? { ...revision, from: '2027-01-02' } : revision;
    state.params = new URLSearchParams({ payrollMonth: '2027-01', payrollRow: person + '///', payrollStaff: 'all' });
    state.register.mockResolvedValueOnce(register({ staffId: person, canManage: true, reason: 'terms' }))
      .mockResolvedValueOnce(register(row))
      .mockResolvedValue(scenario === 'multiple-rows' ? register(row, {
        ...row, periodStart: '2026-12-16', periodEnd: '2027-01-16',
      }) : scenario === 'different-contract' ? register({ ...row, contractId: otherContract })
        : scenario === 'read-only' ? register({ ...row, canManage: false }) : register(row));
    state.read.mockResolvedValueOnce(snapshot([])).mockResolvedValueOnce(snapshot([savedTerm]))
      .mockResolvedValue(snapshot([{ ...savedTerm, active: scenario === 'new-start' }, correctedTerm,
        ...(scenario === 'multiple-terms' ? [correctedTerm] : [])]));
    state.save.mockResolvedValueOnce({ ok: true, data: { status: 'recorded', id: savedTerm.id } })
      .mockResolvedValue({ ok: true, data: { status: 'recorded', id: revision.id } });
    render(page({ staff: person, month: '2027-01', inSettings: true }));
    await screen.findByText(/期間未設定・未計算/);
    fireEvent.change(screen.getByLabelText(/適用開始日/), { target: { value: '2027-01-01' } });
    await chooseCondition('給与の計算方法', 'CareRecordで算定');
    await chooseCondition('締日', '月末');
    await chooseCondition('給与区分', '時給');
    fireEvent.change(screen.getByLabelText(/^時給（円）/), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: '給与条件を保存' }));
    await screen.findByText('設定の変更履歴');
    const back = () => new URL(screen.getByRole('link', { name: '給与一覧へ' }).getAttribute('href')!, 'https://example.invalid');
    await waitFor(() => expect(back().searchParams.get('payrollRow')).toBe(period));
    fireEvent.change(screen.getByLabelText(/^時給（円）/), { target: { value: '1300' } });
    if (scenario === 'new-start') fireEvent.change(screen.getByLabelText(/適用開始日/), { target: { value: '2027-01-02' } });
    fireEvent.change(screen.getByLabelText(/変更理由/), { target: { value: '合成訂正' } });
    fireEvent.click(screen.getByRole('button', { name: '給与条件を保存' }));
    await waitFor(() => expect(state.save).toHaveBeenNthCalledWith(2, 'office', expect.objectContaining({
      staffId: person, contractId: contract, previous: savedTerm.id, from: scenario === 'new-start' ? '2027-01-02' : savedTerm.from,
      policy: expect.objectContaining({ baseYen: '1300' }),
    })));
    await waitFor(() => expect(screen.getByDisplayValue('1300')).toBeTruthy());
    await waitFor(() => {
      const destination = back();
      expect(destination.searchParams.get('payrollMonth')).toBe('2027-01');
      expect(destination.searchParams.get('payrollStaff')).toBe(person);
      expect(destination.searchParams.get('payrollRow')).toBe(scenario === 'unique' ? period : null);
      expect(destination.searchParams.get('payrollPeriod')).toBe(scenario === 'unique' ? '2027-01-01_2027-02-01' : null);
    });
    expect(state.save).toHaveBeenCalledTimes(2);
  });

it.each(['hourly_rate_candidate_v1','hourly_rate_candidate_v2'])('imports %s only after exact Web revision matching and explicit confirmation', async kind => {
  const org='60000000-0000-4000-8000-000000000010', previous='60000000-0000-4000-8000-000000000011';
  state.org=org;
  const selected=rate(previous,contract,'1600');
  state.read.mockResolvedValue(snapshot([selected]));
  state.save.mockResolvedValue({ok:true,data:{status:'recorded',id:'revision'}});
  render(page({staff:person,contract}));
  await screen.findByDisplayValue('1600');
  fireEvent.click(screen.getByText('比較候補を取り込む'));
  const candidate={kind:'hourly_rate_candidate_v1',organization_id:org,staff_id:person,contract_id:contract,expected_term_id:previous,
    effective_on:'2027-02-01',current_base_yen:'1600',candidate_base_yen:'1700',document_id:'regulation',document_version:'v2',clauses:['p4.art3']};
  const text=screen.getByLabelText('比較候補（JSON）');
  fireEvent.change(text,{target:{value:JSON.stringify({...candidate,expected_term_id:statement})}});
  fireEvent.click(screen.getByRole('button',{name:'候補を入力欄へ反映'}));
  expect(await screen.findByText(/対象・適用日・現在の契約版または時給が一致しません/)).toBeTruthy();
  expect(screen.getByDisplayValue('1600')).toBeTruthy();
  expect(state.save).not.toHaveBeenCalled();
  const writeText=vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
  fireEvent.click(screen.getByRole('button',{name:'AI比較用の対象をコピー（金額なし）'}));
  await waitFor(()=>expect(writeText).toHaveBeenCalledTimes(1));
  const coordinates=JSON.parse(writeText.mock.calls[0][0]);
  expect(coordinates.targets[0].current.settingsVersion).toBe(previous);
  expect(coordinates.targets[0].current.fields[0].current).toEqual({kind:'unknown'});
  expect(writeText.mock.calls[0][0]).not.toContain('1600');
  fireEvent.change(text,{target:{value:JSON.stringify({...candidate,kind,current_base_yen:kind==='hourly_rate_candidate_v2'?null:candidate.current_base_yen})}});
  expect(await screen.findByText(/基本時給 1600円 → 1700円/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'候補を入力欄へ反映'}));
  expect(await screen.findByDisplayValue('1700')).toBeTruthy();
  expect(state.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'給与条件を保存'}));
  await waitFor(()=>expect(state.save).toHaveBeenCalledExactlyOnceWith(org,expect.objectContaining({
    staffId:person,contractId:contract,previous,from:'2027-02-01',
    reason:expect.stringContaining('regulation／v2／p4.art3'),policy:expect.objectContaining({baseYen:'1700'}),
  })));
});
