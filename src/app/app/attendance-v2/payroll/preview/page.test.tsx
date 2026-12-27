import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import PayrollTrialPage from './page';

const sample = vi.hoisted(() => ({ list:vi.fn(), context:vi.fn() }));
vi.mock('@/features/attendance-v2/payroll-trial/readPayrollTrialRouteContext', () => ({
  readPayrollTrialTargets: sample.list, readPayrollTrialRouteContext: sample.context,
}));
vi.mock('@/features/attendance-v2/payroll-export/PayrollCsvHeaderWorkspace', () => ({
  PayrollCsvHeaderWorkspace: () => <span>header-only synthetic test panel</span>,
}));
vi.mock('@/features/attendance-v2/payroll-trial/PayrollTrialTargetPicker', () => ({
  PayrollTrialTargetPicker: () => <span>synthetic picker</span>,
  payrollTrialPath: '/app/attendance-v2/payroll/preview',
}));
vi.mock('@/features/attendance-v2/payroll-trial/PayrollTrialWorkspace', () => ({
  PayrollTrialContent: ({ view }: { view:{ state:string } }) => <span>{view.state}</span>,
}));
vi.mock('@/features/attendance-v2/payroll-trial/SyntheticPayrollTrialExamples', () => ({
  SyntheticPayrollTrialExamples: () => <span>synthetic example</span>,
}));
const existingSelection = { target: 'synthetic selected scope', month: '2027-01' };

beforeEach(() => vi.resetAllMocks());

describe('existing payroll preview route', () => {
  it('does not expose the local inspector at an unselected target picker', async () => {
    sample.list.mockResolvedValue([{ key: 'authorized fixture', label: 'fixture' }]);
    const html = renderToStaticMarkup(await PayrollTrialPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('synthetic picker');
    expect(html).not.toContain('header-only synthetic test panel');
    expect(sample.context).not.toHaveBeenCalled();
  });
  it('does not expose the inspector for an OFF or denied target', async () => {
    sample.context.mockResolvedValue({ state: 'unavailable' });
    const html = renderToStaticMarkup(await PayrollTrialPage({ searchParams: Promise.resolve(existingSelection) }));
    expect(html).toContain('unavailable');
    expect(html).not.toContain('header-only synthetic test panel');
  });
  it('mounts the header-only UI after existing admission while the real payroll view remains held', async () => {
    sample.context.mockResolvedValue({ state: 'admitted', selectedInputMonth: existingSelection.month });
    const html = renderToStaticMarkup(await PayrollTrialPage({ searchParams: Promise.resolve(existingSelection) }));
    expect(html).toContain('header-only synthetic test panel');
    expect(html).toContain('held');
    expect(html).toContain('入力した対象月');
    expect(sample.context).toHaveBeenCalledExactlyOnceWith(existingSelection);
    expect(sample.list).not.toHaveBeenCalled();
  });
});
