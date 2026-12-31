import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { PeriodRow } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollPeriodDirectory';
import { PayrollPeriodDirectoryScreen } from './PayrollPeriodDirectoryScreen';

const a = '00000000-0000-4000-8000-000000000001';
const b = '00000000-0000-4000-8000-000000000002';
describe('salary period directory screen', () => {
  it('labels the mid-month period separately, shows the held row reason, keeps the same case and display context in its navigation', () => {
    const row: PeriodRow = {
      caseId: a, workerLabel: '合成職員A', periodStart: '2027-01-01', periodEndExclusive: '2027-02-01',
      statement: { start: '2026-12-16', end: '2027-01-16', stage: 'review', progress: 'pending' }, evidence: { kind: 'calculated' },
    };
    const held: PeriodRow = { ...row, caseId: b, workerLabel: '合成職員B', statement: null, evidence: { kind: 'held', reason: 'value' } };
    const html = renderToStaticMarkup(<ThemeProvider theme={theme}>
      <PayrollPeriodDirectoryScreen directory={{ rows: [row, held], previousCaseId: null, nextCaseId: b }} query={{ periods: '1' }}/>
    </ThemeProvider>);
    expect(html).toContain('給与期間：2026-12-16 から 2027-01-16 の前日まで');
    expect(html).toContain('勤怠算定の対象期間：2027-01-01 から 2027-02-01 の前日まで');
    expect(html).toContain('給与期間未確認');
    expect(html).toContain('確認する箇所：単価・金額根拠');
    expect(html).toContain('算定根拠の確認（対応待ち）');
    expect(html).toContain(a + '/statement?periods=1');
    expect(html).toContain(b + '?periods=1');
    expect(html).not.toContain(b + '/statement');
    expect(html).not.toContain('<form');
  });
});
