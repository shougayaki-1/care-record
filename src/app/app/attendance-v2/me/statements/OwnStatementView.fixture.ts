import type { StatementDetail } from '@/features/attendance-v2/ordinary-payroll-candidate/statement';

// A synthetic period crossing the calendar month. No account or office data.
export const ownStatementFixture: StatementDetail = {
  start: '2026-11-16', end: '2026-12-16', seal: 1,
  calculation: 'ordinary', rounding: 'none', worked: 3600, leave: 0,
  daily: 0, weekly: 0, over60: 0, gross: 1000,
  lines: [{
    label: '基本給', kind: 'base-pay', day: null, unit: 'fixed',
    quantity: null, rate: null, supplied: true,
    units: '3600000000000000000000000',
  }],
};
