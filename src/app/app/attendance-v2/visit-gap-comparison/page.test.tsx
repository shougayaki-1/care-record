// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OwnVisitGapComparisonPage from './page';

const doubles = vi.hoisted(() => ({
  runtime: vi.fn(), admission: vi.fn(), read: vi.fn(), notFound: vi.fn(() => { throw new Error('not-found'); }),
}));
vi.mock('next/navigation', () => ({ notFound: doubles.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: doubles.runtime }));
vi.mock('@/features/attendance-v2/access/selfReadContext', () => ({ readAttendanceV2SelfContext: doubles.admission }));
vi.mock('@/features/attendance-v2/gap-review/readOwnVisitGapMonthComparison', () => ({ readOwnVisitGapMonthComparison: doubles.read }));

const organizationId = '00000000-0000-4000-8000-000000000001';
const query = { organizationId, month: '2028-02' };
const admitted = { status: 'available-context', organizationId, projection: 'comparison', mode: 'comparison' };
const route = (params: Record<string, string | string[] | undefined> = query) =>
  OwnVisitGapComparisonPage({ searchParams: Promise.resolve(params) });
beforeEach(() => {
  vi.clearAllMocks();
  doubles.runtime.mockReturnValue(true);
  doubles.admission.mockResolvedValue(admitted);
  doubles.read.mockResolvedValue({ status: 'unavailable' });
});
afterEach(cleanup);

describe('own visit-gap comparison page', () => {
  it('does not run admission or business reads while OFF, or on invalid office/month or user-supplied identity', async () => {
    doubles.runtime.mockReturnValueOnce(false);
    await expect(route()).rejects.toThrow('not-found');
    for (const params of [{ ...query, organizationId: ['one', 'two'] }, { ...query, month: '2028-00' },
      { ...query, actorId: 'not-a-self-selector' }]) {
      await expect(route(params)).rejects.toThrow('not-found');
    }
    expect(doubles.admission).not.toHaveBeenCalled();
    expect(doubles.read).not.toHaveBeenCalled();
  });

  it('requires the current explicit self-comparison admission, not formal or stale different organization', async () => {
    for (const gate of [{ status: 'unavailable' }, { ...admitted, mode: 'formal' },
      { ...admitted, organizationId: '00000000-0000-4000-8000-000000000002' }]) {
      doubles.admission.mockResolvedValueOnce(gate);
      await expect(route()).rejects.toThrow('not-found');
    }
    expect(doubles.read).not.toHaveBeenCalled();
  });

  it('shows why data cannot be read after admission without claiming there are no exceptions', async () => {
    render(await route());
    expect(doubles.admission).toHaveBeenCalledExactlyOnceWith({ organizationId, projection: 'comparison' });
    expect(doubles.read).toHaveBeenCalledExactlyOnceWith({ organizationId, monthJst: '2028-02' });
    expect(screen.getByRole('status').textContent).toContain('比較の準備ができていません');
    expect(screen.getByRole('status').textContent).toContain('確認済み訪問、分類設定、確認状態');
    expect(screen.queryByText('確認対象の区間はありません')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
