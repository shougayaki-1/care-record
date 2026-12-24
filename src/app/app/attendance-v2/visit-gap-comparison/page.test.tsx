// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OwnVisitGapComparisonPage from './page';

const doubles = vi.hoisted(() => ({
  runtime: vi.fn(), admission: vi.fn(), read: vi.fn(), workspace: vi.fn(),
  notFound: vi.fn(() => { throw new Error('not-found'); }),
}));
vi.mock('next/navigation', () => ({ notFound: doubles.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: doubles.runtime }));
vi.mock('@/features/attendance-v2/access/selfReadContext', () => ({ readAttendanceV2SelfContext: doubles.admission }));
vi.mock('@/features/attendance-v2/gap-review/readOwnVisitGapMonthComparison', () => ({ readOwnVisitGapMonthComparison: doubles.read }));
vi.mock('../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceWorkspace: doubles.workspace }));

const organizationId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const staffId = '00000000-0000-4000-8000-000000000003';
const workspace = { actorId, organizationId };
const query = { month: '2028-02' };
const admitted = {
  status: 'available-context', ...workspace, staffId, projection: 'comparison', mode: 'comparison', modeVersion: 2, grantVersion: 3,
};
const route = (params: Record<string, string | string[] | undefined> = query) =>
  OwnVisitGapComparisonPage({ searchParams: Promise.resolve(params) });
beforeEach(() => {
  vi.clearAllMocks();
  doubles.runtime.mockReturnValue(true);
  doubles.admission.mockResolvedValue(admitted);
  doubles.read.mockResolvedValue({ status: 'unavailable' });
  doubles.workspace.mockResolvedValue(workspace);
});
afterEach(cleanup);

describe('own visit-gap comparison page', () => {
  it('requires a valid month and does not accept URL identities or do any data work while OFF', async () => {
    doubles.runtime.mockReturnValueOnce(false);
    await expect(route()).rejects.toThrow('not-found');
    for (const params of [{ ...query, organizationId }, { ...query, month: ['2028-02', '2028-03'] },
      { ...query, month: '2028-00' }, { ...query, actorId }, { ...query, staffId }]) {
      await expect(route(params)).rejects.toThrow('not-found');
    }
    expect(doubles.workspace).not.toHaveBeenCalled();
    expect(doubles.admission).not.toHaveBeenCalled();
    expect(doubles.read).not.toHaveBeenCalled();
  });

  it('requires current self-comparison admission from the same session and workspace, not formal or a different scope', async () => {
    for (const gate of [{ status: 'unavailable' }, { ...admitted, mode: 'formal' },
      { ...admitted, actorId: staffId }, { ...admitted, organizationId: staffId }]) {
      doubles.admission.mockResolvedValueOnce(gate);
      await expect(route()).rejects.toThrow('not-found');
    }
    expect(doubles.read).not.toHaveBeenCalled();
  });

  it('does not start the comparison reader if the runtime stops during the first admission', async () => {
    doubles.admission.mockImplementationOnce(async () => {
      doubles.runtime.mockReturnValue(false);
      return admitted;
    });
    await expect(route()).rejects.toThrow('not-found');
    expect(doubles.read).not.toHaveBeenCalled();
  });

  it('shows missing evidence for the default JST month without claiming there are no exceptions', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2028-02-29T15:00:00Z'));
      render(await route({}));
      expect(doubles.admission.mock.calls).toEqual([
        [{ organizationId, projection: 'comparison' }],
        [{ organizationId, projection: 'comparison' }],
      ]);
      expect(doubles.read).toHaveBeenCalledExactlyOnceWith({ organizationId, monthJst: '2028-03' });
      expect(screen.getByText('2028年3月（日本時間）')).toBeTruthy();
      expect(screen.getByRole('status').textContent).toContain('比較の準備ができていません');
      expect(screen.getByRole('status').textContent).toContain('確認済み訪問、分類設定、確認状態');
      expect(screen.queryByText('確認対象の区間はありません')).toBeNull();
      expect(document.body.textContent).not.toContain(organizationId);
      expect(screen.queryByRole('button')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('discards even complete empty evidence after workspace or mode/grant generation changes', async () => {
    doubles.read.mockResolvedValue({ status: 'available', items: [] });
    doubles.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ actorId, organizationId: staffId });
    await expect(route()).rejects.toThrow('not-found');

    doubles.admission.mockResolvedValueOnce(admitted).mockResolvedValueOnce({ ...admitted, grantVersion: 4 });
    await expect(route()).rejects.toThrow('not-found');

    doubles.admission.mockResolvedValueOnce(admitted).mockResolvedValueOnce({ ...admitted, modeVersion: 5 });
    await expect(route()).rejects.toThrow('not-found');
    expect(screen.queryByText('確認対象の区間はありません')).toBeNull();
  });
});
