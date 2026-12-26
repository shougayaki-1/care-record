import { describe, expect, it } from 'vitest';
import { rememberReportListReturn, completeReportListReturn } from './reportListRecordReturn';
const scope = { userId: 'u', organizationId: 'o', clientId: '00000000-0000-4000-8000-000000000001',
  reportId: '00000000-0000-4000-8000-000000000002', draftKey: '00000000-0000-4000-8000-000000000003' };
const filters = { organizationId: 'o', filterClientId: scope.clientId, filterStatus: 'approved', filterShiftId: 'shift',
  startDate: '2026-12-01', endDate: '', onlyPending: false, order: 'asc' as const, orderBy: 'start_at' as const };
describe('report return', () => {
  it('restores only fixed list context once', () => {
    rememberReportListReturn(scope, filters, false, false);
    const url = new URL(completeReportListReturn(scope)!, 'https://example.test');
    expect(url.pathname).toBe('/app/reports');
    expect(url.searchParams.get('shiftId')).toBe('shift');
    expect(url.searchParams.get('recordStatus')).toBe('approved');
    expect(url.searchParams.get('from')).toBe('2026-12-01');
    expect(completeReportListReturn(scope)).toBeNull();
  });
  it('refuses mismatched actor or draft and does not transfer old context', () => {
    rememberReportListReturn(scope, filters, false, false);
    expect(completeReportListReturn({ ...scope, draftKey: 'other' })).toBeNull();
    expect(completeReportListReturn({ ...scope, userId: 'other' })).toBeNull();
    expect(completeReportListReturn(scope)).toBeNull();
  });
});
