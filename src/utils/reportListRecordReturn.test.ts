import { afterEach, describe, expect, it, vi } from 'vitest';
import { rememberReportListReturn, completeReportListReturn, takeReportListReturnPosition, clearReportListRecordReturn, prepareReportListReadbackReturn } from './reportListRecordReturn';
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

afterEach(() => { clearReportListRecordReturn(); vi.useRealTimers(); });
function returnToken(page = 2, index = 17) {
  rememberReportListReturn(scope, filters, false, false, { page, index });
  const url = new URL(completeReportListReturn(scope)!, 'https://example.test');
  expect(url.searchParams.has('page')).toBe(false);
  expect(url.toString()).not.toContain(scope.reportId);
  return url.searchParams.get('reportReturn');
}
it('restores one opaque position only for the original actor, organization and filters', () => {
  const token = returnToken();
  expect(token).toBeTruthy();
  expect(takeReportListReturnPosition(scope, 'wrong', filters, false, false)).toBeNull();
  expect(takeReportListReturnPosition(scope, token, filters, false, false)).toEqual({ page: 2, index: 17, reportId: scope.reportId });
  expect(takeReportListReturnPosition(scope, token, filters, false, false)).toBeNull();
});
it.each([
  { actor: { ...scope, userId: 'other' }, filters, month: false, exportView: false },
  { actor: { ...scope, organizationId: 'other' }, filters, month: false, exportView: false },
  { actor: scope, filters: { ...filters, filterClientId: 'all' }, month: false, exportView: false },
  { actor: scope, filters: { ...filters, startDate: '2027-01-01' }, month: false, exportView: false },
  { actor: scope, filters, month: true, exportView: false },
  { actor: scope, filters, month: false, exportView: true },
])('discards a matching token if any current context changed', ({ actor, filters: current, month, exportView }) => {
  const token = returnToken();
  expect(takeReportListReturnPosition(actor, token, current, month, exportView)).toBeNull();
  expect(takeReportListReturnPosition(scope, token, filters, false, false)).toBeNull();
});
it('expires, clears on workspace reset, and rejects invalid positions', () => {
  vi.useFakeTimers();
  const expired = returnToken(); vi.advanceTimersByTime(30_001);
  expect(takeReportListReturnPosition(scope, expired, filters, false, false)).toBeNull();
  const cleared = returnToken(); clearReportListRecordReturn();
  expect(takeReportListReturnPosition(scope, cleared, filters, false, false)).toBeNull();
  expect(returnToken(-1, 0)).toBeNull();
  expect(returnToken(1, 50)).toBeNull();
});
it('unknown-outcome readback return preserves only the original one-use navigation', () => {
  rememberReportListReturn(scope, filters, false, false, { page: 3, index: 0 });
  const exit = prepareReportListReadbackReturn(scope)!;
  const href = exit()!; const token = new URL(href, 'https://example.test').searchParams.get('reportReturn');
  expect(exit()).toBe(href);
  expect(takeReportListReturnPosition(scope, token, filters, false, false)?.page).toBe(3);
  const fallback = new URL(exit()!, 'https://example.test');
  expect(fallback.searchParams.has('reportReturn')).toBe(false);
  expect(fallback.searchParams.get('recordStatus')).toBe('approved');
});

it('interrupted readback preserves original filters after position expiry, but not after scope invalidation', () => {
  vi.useFakeTimers();
  rememberReportListReturn(scope, filters, true, true, { page: 3, index: 0 });
  const exit = prepareReportListReadbackReturn(scope)!;
  const initial = new URL(exit()!, 'https://example.test');
  const token = initial.searchParams.get('reportReturn');
  vi.advanceTimersByTime(30_001);
  initial.searchParams.delete('reportReturn');
  expect(new URL(exit()!, 'https://example.test').href).toBe(initial.href);
  expect(takeReportListReturnPosition(scope, token, filters, true, true)).toBeNull();
  vi.advanceTimersByTime(30 * 60 * 1000 - 30_001);
  expect(exit()).toBeNull();

  rememberReportListReturn(scope, filters, false, false, { page: 3, index: 0 });
  const reset = prepareReportListReadbackReturn(scope)!;
  clearReportListRecordReturn();
  expect(reset()).toBeNull();

  rememberReportListReturn(scope, filters, false, false, { page: 3, index: 0 });
  const superseded = prepareReportListReadbackReturn(scope)!;
  rememberReportListReturn(scope, filters, false, false);
  expect(superseded()).toBeNull();
});
