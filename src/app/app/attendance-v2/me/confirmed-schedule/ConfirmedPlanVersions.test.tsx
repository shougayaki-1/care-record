// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfirmedPlanVersions } from './ConfirmedPlanVersions';

const original = {
  version: 3,
  proposedAt: '2028-02-01T00:00:00Z', confirmedAt: '2028-02-01T00:15:00Z',
  plan: { kind: 'scheduled' as const, intervals: [{ startSecond: 32400, endSecond: 36000 }] },
};
const updated = {
  ...original, version: 11, proposedAt: '2028-02-28T15:00:00Z', confirmedAt: '2028-02-28T15:15:00Z',
};
afterEach(cleanup);

describe('confirmed plan endpoint display only', () => {
  it('compares the recorded endpoints, preserving seconds, timezone and each version timestamp', () => {
    render(<ConfirmedPlanVersions original={original} latest={{ ...updated, plan: { kind: 'scheduled', intervals: [
      { startSecond: 32401, endSecond: 39601 },
    ] } }} />);
    expect(screen.getByText('追加された時間帯：10:00〜11:00:01')).toBeTruthy();
    expect(screen.getByText('予定から外れた時間帯：09:00〜09:00:01')).toBeTruthy();
    expect(screen.getByText('2028/02/29 0:00').getAttribute('datetime')).toBe(updated.proposedAt);
    expect(screen.getByText('2028/02/29 0:15').getAttribute('datetime')).toBe(updated.confirmedAt);
    expect(screen.getByText('2028/02/01 9:00').getAttribute('datetime')).toBe(original.proposedAt);
    expect(screen.getByText('2028/02/01 9:15').getAttribute('datetime')).toBe(original.confirmedAt);
    expect(screen.getByRole('heading', { name: '最新の確定版（版 11・日本時間）' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '最初の確定版（版 3・日本時間）' })).toBeTruthy();
    expect(screen.queryByText(/8回|勤務実績|所定時間/)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('does not report a changed time when only the partition of a confirmed interval changes', () => {
    render(<ConfirmedPlanVersions original={original} latest={{ ...updated, plan: { kind: 'scheduled', intervals: [
      { startSecond: 32400, endSecond: 34200 }, { startSecond: 34200, endSecond: 36000 },
    ] } }} />);
    expect(screen.getByText('予定の状態と時間帯は同じです。')).toBeTruthy();
    expect(screen.queryByText(/追加された時間帯|予定から外れた時間帯/)).toBeNull();
  });
  it('shows cancellation and previous scheduled intervals without deriving nonwork', () => {
    render(<ConfirmedPlanVersions original={original} latest={{ ...updated, plan: { kind: 'cancelled', intervals: [] } }} />);
    expect(screen.getByText('勤務予定あり → 取消')).toBeTruthy();
    expect(screen.getByText('予定から外れた時間帯：09:00〜10:00')).toBeTruthy();
    expect(screen.queryByText(/非勤務|0時間/)).toBeNull();
  });
  it('does not fabricate a prior version when the sole confirmed plan is no-schedule', () => {
    render(<ConfirmedPlanVersions original={null} latest={{ ...updated, plan: { kind: 'no-schedule', intervals: [] } }} />);
    expect(screen.getByText('予定なし（人間確認済みの版）')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /最初の確定版/ })).toBeNull();
    expect(screen.queryByText(/0時間|追加された時間帯|予定から外れた時間帯/)).toBeNull();
  });
});
