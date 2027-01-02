import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { completeStatisticsRecordReturn, rememberStatisticsRecordReturn, takeStatisticsRecordReturn, takeStatisticsRecordReturnLocation } from './statisticsRecordReturn';

const scope = {
  userId: 'user-a', organizationId: 'office-a',
  clientId: '00000000-0000-4000-8000-000000000001',
  reportId: '00000000-0000-4000-8000-000000000002',
  draftKey: '00000000-0000-4000-8000-000000000003',
};
const month = '2026-02';

function tokenOf(url: string | null): string {
  if (!url) throw new Error('Expected a return path');
  const target = new URL(url, 'https://care-record.invalid');
  expect(target.pathname).toBe('/app/statistics');
  expect([...target.searchParams.keys()]).toEqual(['recordReturn']);
  return target.searchParams.get('recordReturn')!;
}

describe('statistics record return', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    rememberStatisticsRecordReturn(scope, '');
  });
  afterEach(() => vi.useRealTimers());

  it('restores only the original month once after a matching approval or remand', () => {
    expect(rememberStatisticsRecordReturn(scope, month)).toBe(true);
    const token = tokenOf(completeStatisticsRecordReturn(scope));
    expect(completeStatisticsRecordReturn(scope)).toBeNull();
    expect(takeStatisticsRecordReturn(scope, 'wrong-token')).toBeNull();
    expect(takeStatisticsRecordReturn(scope, token)).toBe(month);
    expect(takeStatisticsRecordReturn(scope, token)).toBeNull();
  });

  it('rejects a direct-open draft, a mismatched report, and another user or office', () => {
    expect(completeStatisticsRecordReturn(scope)).toBeNull();
    rememberStatisticsRecordReturn(scope, month);
    expect(completeStatisticsRecordReturn({ ...scope, draftKey: 'different-draft' })).toBeNull();
    expect(completeStatisticsRecordReturn({ ...scope, reportId: 'different-report' })).toBeNull();
    expect(completeStatisticsRecordReturn(scope)).toBeNull();
    for (const untrusted of [{ userId: 'another-user' }, { organizationId: 'another-office' }]) {
      rememberStatisticsRecordReturn(scope, month);
      expect(completeStatisticsRecordReturn({ ...scope, ...untrusted })).toBeNull();
      rememberStatisticsRecordReturn(scope, month);
      const token = tokenOf(completeStatisticsRecordReturn(scope));
      expect(takeStatisticsRecordReturn({ ...scope, ...untrusted }, token)).toBeNull();
    }
  });

  it('expires work and return receipts; rejects malformed month or record path inputs', () => {
    expect(rememberStatisticsRecordReturn(scope, '2026-13')).toBe(false);
    expect(rememberStatisticsRecordReturn(scope, '0099-01')).toBe(false);
    expect(rememberStatisticsRecordReturn({ ...scope, clientId: '//other.example' }, month)).toBe(false);
    rememberStatisticsRecordReturn(scope, month);
    vi.advanceTimersByTime(30 * 60 * 1000);
    expect(completeStatisticsRecordReturn(scope)).toBeNull();
    rememberStatisticsRecordReturn(scope, month);
    const token = tokenOf(completeStatisticsRecordReturn(scope));
    vi.advanceTimersByTime(30 * 1000);
    expect(takeStatisticsRecordReturn(scope, token)).toBeNull();
  });
});


it('restores the same staff/client statistics view using the existing opaque return receipt', () => {
  for (const tabIndex of [0, 1] as const) {
    expect(rememberStatisticsRecordReturn(scope, month, tabIndex)).toBe(true);
    const returned = completeStatisticsRecordReturn(scope)!;
    const token = tokenOf(returned);
    expect(takeStatisticsRecordReturnLocation(scope, token)).toEqual({ month, tabIndex });
    expect(takeStatisticsRecordReturnLocation(scope, token)).toBeNull();
  }
});
