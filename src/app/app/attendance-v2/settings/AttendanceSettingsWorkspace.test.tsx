// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AttendanceSettingsPanels, AttendanceSettingsWorkspace } from './AttendanceSettingsWorkspace';

const mocks = vi.hoisted(() => ({ work: vi.fn(), payroll: vi.fn(), params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.params }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: { id: 'office' } }) }));
vi.mock('@/features/attendance/AttendanceNavigation', async () => {
  const { createContext } = await import('react');
  return { OfficeChanged: createContext(null), useAttendancePermission: () => ({
    owner:true, work_settings:true, attendance:true, payroll_manage:true, payroll_read:true,
  }) };
});
vi.mock('@/features/attendance/AttendanceSettingsPanel', () => ({
  AttendanceSettingsPanel: () => <div>事業所の運用設定</div>,
}));
vi.mock('./work/WorkSettingsEditor', () => ({
  WorkSettingsEditor: ({ section }: { section: string }) => {
    mocks.work(section);
    return <><div>勤務設定: {section}</div><input aria-label="勤務設定入力" /></>;
  },
}));
vi.mock('./payroll/PayrollSettingsPage', () => ({
  PayrollSettingsPage: (props: object) => {
    mocks.payroll(props);
    return <div>給与条件の編集</div>;
  },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.params = new URLSearchParams(); });

it('preserves one existing work editor and its input between the allowed tabs', () => {
  render(<AttendanceSettingsPanels org="office" owner canWork canPayroll />);
  const tabs = screen.getAllByRole('tab').map(tab => tab.textContent);
  expect(tabs).toEqual(['運用', '勤務規則', '休日・休暇・上限', '給与条件']);
  expect(screen.getByText('勤務設定: rules')).toBeTruthy();
  expect(mocks.payroll).not.toHaveBeenCalled();
  const input = screen.getByRole('textbox', { name: '勤務設定入力' }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: '合成入力' } });
  fireEvent.click(screen.getByRole('tab', { name: '休日・休暇・上限' }));
  expect(screen.getByText('勤務設定: individual')).toBeTruthy();
  expect(screen.getByRole('textbox', { name: '勤務設定入力' })).toBe(input);
  fireEvent.click(screen.getByRole('tab', { name: '給与条件' }));
  expect(screen.getByText('給与条件の編集')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '勤務規則' }));
  expect(screen.getByRole('textbox', { name: '勤務設定入力' })).toBe(input);
  expect(input.value).toBe('合成入力');
  const panel = screen.getByRole('tabpanel');
  expect(screen.getByRole('tab', { name: '勤務規則' }).getAttribute('aria-controls')).toBe(panel.id);
});

it('opens the exact linked payroll editor without reading unrelated settings for a specialised manager', () => {
  render(<AttendanceSettingsPanels org="office" owner={false} canWork={false} canPayroll initialPane="payroll"
    payrollTarget={{ staff: 'example-staff', month: '2027-01', contract: 'example-contract' }} />);
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['給与条件']);
  expect(mocks.work).not.toHaveBeenCalled();
  expect(mocks.payroll).toHaveBeenCalledWith({
    staff: 'example-staff', month: '2027-01', contract: 'example-contract', inSettings: true,
  });
});

it('does not mount an unauthorised payroll pane even when the requested tab is payroll', () => {
  render(<AttendanceSettingsPanels org="office" owner={false} canWork canPayroll={false} initialPane="payroll" />);
  expect(screen.queryByRole('tab', { name: '給与条件' })).toBeNull();
  expect(mocks.payroll).not.toHaveBeenCalled();
  expect(screen.getByText('勤務設定: rules')).toBeTruthy();
});

it('preserves work and payroll coordinates on a rule link and explicit office tab navigation', () => {
  const staff = '60000000-0000-4000-8000-000000000001';
  mocks.params = new URLSearchParams({
    settingsPane: 'rules', ruleDate: '2026-12-31',
    fromWork:'work', staff, start:'2027-01-01',end:'2027-02-01',day:'2027-01-02',
    returnTo:'https://example.invalid',
  });
  const view = render(<AttendanceSettingsWorkspace />);
  const back = screen.getByRole('link',{name:'勤務実績に戻る'});
  const url = new URL(back.getAttribute('href')!, 'https://care-record.invalid');
  expect(url.pathname).toBe('/app/attendance-v2/work');
  expect(url.searchParams.get('staff')).toBe(staff);
  expect(url.searchParams.get('day')).toBe('2027-01-02');
  expect(url.searchParams.get('start')).toBe('2027-01-01');
  expect(url.searchParams.has('returnTo')).toBe(false);
  mocks.params = new URLSearchParams({settingsPane:'office',payrollMonth:'2027-01',payrollStaff:'all',payrollPage:'2'});
  view.rerender(<AttendanceSettingsWorkspace />);
  expect(screen.getByRole('tab',{name:'運用'}).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('link',{name:'給与管理に戻る'}).getAttribute('href')).toContain('payrollPage=2');
});
