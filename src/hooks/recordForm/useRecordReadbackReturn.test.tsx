// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rememberStatisticsRecordReturn, takeStatisticsRecordReturn } from '@/utils/statisticsRecordReturn';
import { rememberReportListReturn } from '@/utils/reportListRecordReturn';
import { useRecordReadbackReturn } from './useRecordReadbackReturn';

const showToast = vi.hoisted(() => vi.fn());
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast }) }));

const scope = {
  userId: 'user', organizationId: 'org',
  clientId: '00000000-0000-4000-8000-000000000001',
  reportId: '00000000-0000-4000-8000-000000000002',
  draftKey: '00000000-0000-4000-8000-000000000003',
};
const filters = {
  organizationId: 'org', filterClientId: scope.clientId, filterStatus: 'approved', filterShiftId: '',
  startDate: '2026-12-01', endDate: '', onlyPending: false, order: 'asc' as const, orderBy: 'start_at' as const,
};
beforeEach(() => {
  showToast.mockClear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(0);
  rememberStatisticsRecordReturn(scope, '');
  rememberReportListReturn({ ...scope, draftKey: '' }, filters, false, false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function interrupted() {
  const router = { push: vi.fn() };
  const { result } = renderHook(() => useRecordReadbackReturn('scope', router));
  const retry = (target = scope) => act(() => { result.current.navigate(target); });
  act(() => {
    result.current.navigate(scope);
    result.current.navigate(scope);
  });
  expect(router.push).toHaveBeenCalledOnce();
  const path = router.push.mock.calls[0][0] as string;
  const fallback = (target = scope) => {
    retry(target);
    expect(router.push).toHaveBeenLastCalledWith('/app/reports');
    expect(showToast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('復元できない'), 'warning');
  };
  return { router, path, retry, fallback };
}

it('does not renew a statistics receipt while retrying', () => {
  rememberStatisticsRecordReturn(scope, '2026-12');
  const { router, path, retry, fallback } = interrupted();
  expect(path).toMatch(/^\/app\/statistics\?recordReturn=/);
  vi.setSystemTime(29_999);
  retry();
  expect(router.push).toHaveBeenCalledTimes(2);
  expect(router.push).toHaveBeenLastCalledWith(path);
  expect(showToast).not.toHaveBeenCalled();
  vi.setSystemTime(30_000);
  fallback();
});

it('does not reuse a consumed statistics receipt', () => {
  rememberStatisticsRecordReturn(scope, '2026-12');
  const { path, fallback } = interrupted();
  const token = new URL(path, 'https://example.test').searchParams.get('recordReturn');
  expect(takeStatisticsRecordReturn(scope, token)).toBe('2026-12');
  fallback();
});

it('retains only the remaining list lifetime from the original entry', () => {
  rememberReportListReturn(scope, filters, false, false);
  vi.setSystemTime(1_799_000);
  const { router, path, retry, fallback } = interrupted();
  expect(path).toContain('/app/reports?');
  vi.setSystemTime(1_799_999);
  retry();
  expect(router.push).toHaveBeenCalledTimes(2);
  expect(router.push).toHaveBeenLastCalledWith(path);
  vi.setSystemTime(1_800_000);
  fallback();
});

it.each(['userId', 'organizationId', 'clientId', 'reportId', 'draftKey'])('does not transfer a return across %s', field => {
  rememberReportListReturn(scope, filters, false, false);
  interrupted().fallback({ ...scope, [field]: 'other' });
});

it('does not reuse or consume a newly remembered list context', () => {
  rememberReportListReturn(scope, filters, false, false);
  const { fallback } = interrupted();
  rememberReportListReturn(scope, filters, true, true);
  fallback();
  expect(interrupted().path).toContain('view=export');
});

it('only returns to attendance for the same original and draft after readback', () => {
  const previous = window.location.href;
  const path = '/app/record/' + scope.clientId + '?reportId=' + scope.reportId + '&draftKey=' + scope.draftKey;
  try {
    window.history.replaceState(null, '', path + '&fromWork=personal&day=2027-01-07&view=list');
    const target = interrupted();
    expect(target.path).toBe('/app/attendance-v2/me/work?day=2027-01-07&view=list');
    window.history.replaceState(null, '', path + '&draftKey=other&fromWork=personal&day=2027-01-07');
    target.fallback();
  } finally {
    window.history.replaceState(null, '', previous);
  }
});
