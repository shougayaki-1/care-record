// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PayrollTrialPage, { dynamic } from '@/app/app/attendance-v2/payroll/preview/page';
import { readPayrollTrialRouteContext, readPayrollTrialTargets } from './readPayrollTrialRouteContext';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), client: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.auth, createSessionClient: mocks.client }));

const office = 'a3040000-0000-4000-8000-000000000010';
const staff = 'a3040000-0000-4000-8000-000000000040';
const actor = 'a3040000-0000-4000-8000-000000000001';
const input = { office, staff, month: '2032-02' };
const facts = { organizationId: office, staffId: staff, actorId: actor, periodStart: '2032-02-01',
  mode: 'formal', modeVersion: 18, grantVersion: 16, sealed: { headVersion: 21, resultVersion: 20 } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  mocks.auth.mockResolvedValue({ id: actor, sessionId: 'fixture-session' });
  mocks.client.mockResolvedValue({ rpc: mocks.rpc });
  mocks.rpc.mockResolvedValue({ data: facts, error: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('actual admin payroll trial URL (#304)', () => {
  it('remains OFF before authentication or DB calls and uses a dynamic server entry', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', '');
    expect(dynamic).toBe('force-dynamic');
    render(await PayrollTrialPage({ searchParams: Promise.resolve(input) }));
    expect(screen.getByRole('status').textContent).toContain('給与の試算は表示できません');
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('withholds amounts even with validated active authentication, exact scope and a sealed receipt', async () => {
    render(await PayrollTrialPage({ searchParams: Promise.resolve(input) }));
    expect(mocks.auth).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_v2_payroll_trial_context', {
      p_organization_id: office, p_staff_id: staff, p_period_start: '2032-02-01',
    });
    expect(screen.getByRole('status').textContent).toContain('試算保留');
    expect(screen.getByText(/適用単価と元データの版を照合できない/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(/a304|fixture-/)).toBeNull();
  });

  it.each([
    { month: '2032-00' }, { staff: ['repeated', staff] }, { actor },
  ])('rejects malformed selections and identity not supplied by authentication: %o', async (patch) => {
    expect(await readPayrollTrialRouteContext({ ...input, ...patch })).toEqual({ state: 'unavailable' });
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it.each([
    { organizationId: actor }, { staffId: actor }, { actorId: staff }, { periodStart: '2032-03-01' },
    { mode: 'comparison' }, { grantVersion: 0 }, { sealed: { ...facts.sealed, workedSeconds: 36000 } },
  ])('accepts neither unrelated receipt scope nor unsupported payloads: %o', async (patch) => {
    mocks.rpc.mockResolvedValue({ data: { ...facts, ...patch }, error: null });
    expect(await readPayrollTrialRouteContext(input)).toEqual({ state: 'unavailable' });
  });

  it('distinguishes admitted scope from a denied or missing receipt without returning sensitive data', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { ...facts, mode: 'comparison', sealed: null }, error: null });
    expect(await readPayrollTrialRouteContext(input)).toEqual({ state: 'admitted', sealed: 'absent' });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await readPayrollTrialRouteContext(input)).toEqual({ state: 'unavailable' });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'fixture internal DB error' } });
    expect(await readPayrollTrialRouteContext(input)).toEqual({ state: 'unavailable' });
  });
});


describe('trial target picker entry', () => {
  const choices = { actorId: actor, targets: [{
    organizationId: office, staffId: staff, organizationLabel: '合成事業所', staffLabel: '合成職員',
  }] };

  it('mounts the normal chooser at the URL without exposing other workers or running the preview', async () => {
    mocks.rpc.mockResolvedValue({ data: choices, error: null });
    const page = await PayrollTrialPage({ searchParams: Promise.resolve({}) });
    render(page);
    const select = screen.getByRole('combobox', { name: /対象職員/ });
    expect(screen.getByRole('option', { name: '合成職員（合成事業所）' })).toBeTruthy();
    expect((select as HTMLSelectElement).options).toHaveLength(2);
    expect((screen.getByLabelText(/対象月/) as HTMLInputElement).type).toBe('month');
    expect(screen.getByRole('button', { name: '試算条件を確認' }).closest('form')?.getAttribute('action'))
      .toBe('/app/attendance-v2/payroll/preview');
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('list_attendance_v2_payroll_trial_targets');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('submits a picker value only through a fresh exact-scope call', async () => {
    render(await PayrollTrialPage({ searchParams: Promise.resolve({ target: `${office}.${staff}`, month: '2032-02' }) }));
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_v2_payroll_trial_context', {
      p_organization_id: office, p_staff_id: staff, p_period_start: '2032-02-01',
    });
    expect(screen.getByRole('status').textContent).toContain('試算保留');
    expect(screen.getByRole('link', { name: '別の対象・月を選ぶ' })).toBeTruthy();
    expect(screen.queryByText(/a304|fixture-/)).toBeNull();
  });

  it('OFF does not attempt to list choices or authenticate', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    render(await PayrollTrialPage({ searchParams: Promise.resolve({}) }));
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('distinguishes identically named choices without using a broad staff directory', async () => {
    const anotherStaff = 'a3040000-0000-4000-8000-000000000041';
    mocks.rpc.mockResolvedValue({ data: { ...choices, targets: [
      ...choices.targets, { ...choices.targets[0], staffId: anotherStaff },
    ] }, error: null });
    const selections = await readPayrollTrialTargets();
    expect(selections).toHaveLength(2);
    expect(selections?.[0].label).not.toBe(selections?.[1].label);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('list_attendance_v2_payroll_trial_targets');
  });

  it.each([
    { ...choices, actorId: staff },
    { ...choices, targets: [...choices.targets, ...choices.targets] },
    { ...choices, targets: [{ ...choices.targets[0], rate: 1300 }] },
    { ...choices, targets: [{ ...choices.targets[0], staffLabel: '' }] },
    null,
  ])('rejects unexpected authorization/projection metadata: %o', async (data) => {
    mocks.rpc.mockResolvedValue({ data, error: null });
    expect(await readPayrollTrialTargets()).toBeNull();
  });

  it('does not say an unconfirmed month is finalized', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...facts, sealed: null }, error: null });
    render(await PayrollTrialPage({ searchParams: Promise.resolve(input) }));
    expect(screen.getByText(/この対象月の現在の確定実績を確認できない/)).toBeTruthy();
    expect(screen.queryByText(/確定版は確認できました/)).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('rechecks a selected target instead of using the rendered list as a grant', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    render(await PayrollTrialPage({ searchParams: Promise.resolve({ target: `${office}.${staff}`, month: '2032-02' }) }));
    expect(screen.getByRole('status').textContent).toContain('給与の試算は表示できません');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
