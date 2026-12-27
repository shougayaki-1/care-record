// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRecordMenuGuard, RecordMenuGuardContext } from '@/context/RecordMenuGuard';
import { AttendanceMenuBoundary } from '../AttendanceMenuBoundary';
import { OwnVisitDutyPanel } from './VisitDutyPanels';

const mocks = vi.hoisted(() => ({ router: { push: vi.fn() }, confirm: vi.fn(), toast: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('guards only local changes to the visit declaration and respects cancellation or scope replacement', async () => {
  const menu = createRecordMenuGuard();
  const submit = vi.fn();
  const view = {
    workDate: '2026-06-10', source: { status: 'observed' as const, intervals: [{ startSecond: 32400, endSecond: 36000 }] },
    current: null, previousConfirmed: null, canSubmit: true,
  };
  const { unmount } = render(<RecordMenuGuardContext.Provider value={menu}>
    <AttendanceMenuBoundary subject="訪問勤務">
      <OwnVisitDutyPanel view={view} submit={submit} />
    </AttendanceMenuBoundary>
  </RecordMenuGuardContext.Provider>);
  expect(menu.shouldBlock('/app/profile')).toBe(false);
  const start = screen.getByLabelText(/^区間 1 開始/);
  fireEvent.change(start, { target: { value: '09:00' } });
  mocks.confirm.mockResolvedValueOnce(false);
  await act(async () => { expect(menu.shouldBlock('/app/profile')).toBe(true); });
  expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: '訪問勤務の入力を破棄しますか？' }));
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('09:00')).toBe(start);
  fireEvent.change(start, { target: { value: '' } });
  expect(menu.hasPendingRecord()).toBe(false);
  fireEvent.click(screen.getByRole('checkbox', { name: /全区間を本人/ }));
  const switchOrg = vi.fn();
  mocks.confirm.mockResolvedValueOnce(true);
  await act(async () => { expect(menu.shouldBlock(switchOrg)).toBe(true); unmount(); });
  expect(switchOrg).not.toHaveBeenCalled();
  expect(menu.hasPendingRecord()).toBe(false);
  expect(submit).not.toHaveBeenCalled();
});
