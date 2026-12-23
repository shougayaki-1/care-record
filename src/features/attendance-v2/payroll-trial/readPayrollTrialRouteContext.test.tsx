// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  mocks.auth.mockResolvedValue({ id: actor, sessionId: 'fixture-session' });
  mocks.client.mockResolvedValue({ rpc: mocks.rpc });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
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
    expect(screen.queryByRole('region', { name: '架空データの基本給試算デモ' })).toBeNull();
    expect(screen.queryByText(/入力した対象月/)).toBeNull();
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('withholds amounts after admission and does not ask SQL about any month', async () => {
    render(await PayrollTrialPage({ searchParams: Promise.resolve(input) }));
    expect(mocks.auth).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('can_attendance_v2_payroll_trial', {
      p_organization_id: office, p_staff_id: staff,
    });
    expect(screen.getByRole('status').textContent).toContain('試算保留');
    expect(screen.getByText(/正式な実働・単価の読み取りに接続していません/)).toBeTruthy();
    expect(screen.getByText('入力した対象月（日本時間）：2032-02')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(/a304|fixture-/)).toBeNull();
  });

  it('operates on fixed fictional examples only and stays disconnected from the selected worker', async () => {
    render(await PayrollTrialPage({ searchParams: Promise.resolve(input) }));
    const demo = screen.getByRole('region', { name: '架空データの基本給試算デモ' });
    expect(demo).not.toBeNull();
    expect(demo.innerHTML).not.toMatch(/a304|fixture-session|2032-02|demo-worker/);
    expect(demo.querySelector('input, textarea, form, a')).toBeNull();
    expect(within(demo).queryByRole('status')).toBeNull();

    const first = within(demo).getByRole('button', { name: '時給差 +100円・残り予定あり' });
    fireEvent.click(first);
    expect(first.getAttribute('aria-pressed')).toBe('true');
    const value = () => within(demo).getByRole('status', { name: '架空の試算結果' }).textContent;
    expect(value()).toContain('架空の実働分：+1,000円');
    expect(value()).toContain('架空の残り予定分：+200円');
    expect(value()).toContain('架空の月見込み：+1,200円');

    fireEvent.click(within(demo).getByRole('button', { name: '時給差 +100円・残り予定不明' }));
    expect(first.getAttribute('aria-pressed')).toBe('false');
    expect(value()).toContain('架空の実働分：+1,000円');
    expect(value()).toContain('架空の月見込み：残り予定が不明のため保留');
    expect(value()).not.toContain('+1,200円');

    fireEvent.click(within(demo).getByRole('button', { name: '1秒分の円未満' }));
    expect(value()).toContain('架空の実働分：+1/3600円');
    expect(value()).not.toContain('+1,000円');
    expect(screen.getByText(/実データに基づく金額は表示しません/)).toBeTruthy();
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('can_attendance_v2_payroll_trial', {
      p_organization_id: office, p_staff_id: staff,
    });
    expect(mocks.auth).toHaveBeenCalledTimes(1);
  });

  it.each([
    { month: '2032-00' }, { staff: ['repeated', staff] }, { actor },
  ])('rejects malformed selections and identity not supplied by authentication: %o', async (patch) => {
    expect(await readPayrollTrialRouteContext({ ...input, ...patch })).toEqual({ state: 'unavailable' });
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it.each([false, null, undefined, 'true', 1, {}, { state: 'admitted' }])(
    'requires an exact trusted Boolean true from the RPC: %o', async data => {
      mocks.rpc.mockResolvedValue({ data, error: null });
      expect(await readPayrollTrialRouteContext(input)).toEqual({ state: 'unavailable' });
    },
  );

  it('rechecks the process switch before returning an admitted projection', async () => {
    mocks.rpc.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return { data: true, error: null };
    });
    expect(await readPayrollTrialRouteContext(input)).toEqual({ state: 'unavailable' });
  });
});


describe.each([
  { label: 'selected trial target', request: () => readPayrollTrialRouteContext(input), unavailable: { state: 'unavailable' } },
  { label: 'target picker', request: readPayrollTrialTargets, unavailable: null },
])('in-flight process switch for $label', ({ request, unavailable }) => {
  it('does not create a client or read after the switch turns OFF while authenticating', async () => {
    mocks.auth.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return { id: actor, sessionId: 'fixture-session' };
    });
    expect(await request()).toEqual(unavailable);
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('does not start the RPC after the switch turns OFF while creating the client', async () => {
    mocks.client.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return { rpc: mocks.rpc };
    });
    expect(await request()).toEqual(unavailable);
    expect(mocks.rpc).not.toHaveBeenCalled();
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
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('can_attendance_v2_payroll_trial', {
      p_organization_id: office, p_staff_id: staff,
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

  it('renders the same hold state for the UI month choices with no month-dependent backend call', async () => {
    const display = render(await PayrollTrialPage({ searchParams: Promise.resolve(input) }));
    const initial = screen.getByRole('status').textContent;
    display.rerender(await PayrollTrialPage({ searchParams: Promise.resolve({ ...input, month: '2032-03' }) }));
    expect(screen.getByRole('status').textContent).toBe(initial);
    expect(screen.queryByText('入力した対象月（日本時間）：2032-02')).toBeNull();
    expect(screen.getByText('入力した対象月（日本時間）：2032-03')).toBeTruthy();
    expect(screen.queryByText(/確定版は確認できました|この対象月の現在の確定実績/)).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(mocks.rpc.mock.calls).toEqual([
      ['can_attendance_v2_payroll_trial', { p_organization_id: office, p_staff_id: staff }],
      ['can_attendance_v2_payroll_trial', { p_organization_id: office, p_staff_id: staff }],
    ]);
  });

  it('rechecks a selected target instead of using the rendered list as a grant', async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    render(await PayrollTrialPage({ searchParams: Promise.resolve({ target: `${office}.${staff}`, month: '2032-02' }) }));
    expect(screen.getByRole('status').textContent).toContain('給与の試算は表示できません');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText(/入力した対象月/)).toBeNull();
    expect(screen.queryByRole('region', { name: '架空データの基本給試算デモ' })).toBeNull();
  });
});
