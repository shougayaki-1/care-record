// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRecordMenuGuard, RecordMenuGuardContext } from '@/context/RecordMenuGuard';
import { ExternalWorkDateSelector, ExternalWorkOwnForm, ExternalWorkReviewerForm, type ExternalWorkActionResult } from './ExternalWorkPanels';
import type { ExternalWorkProjection } from './externalWorkModel';

const mocks = vi.hoisted(() => ({ router: { push: vi.fn() }, confirm: vi.fn(), toast: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const date = '2026-06-30';
const href = '/app/attendance-v2/me/external-work';
function mount(children: React.ReactNode) {
  const menu = createRecordMenuGuard();
  const page = render(<RecordMenuGuardContext.Provider value={menu}>
    <ExternalWorkDateSelector date={date} path={href}>{children}</ExternalWorkDateSelector>
  </RecordMenuGuardContext.Provider>);
  return { menu, ...page };
}

it('protects hidden edits, preserves cancelled inputs and discards stale workspace continuations', async () => {
  const { menu, unmount } = mount(<ExternalWorkOwnForm date={date} href={href} current={null} action={vi.fn()}>{null}</ExternalWorkOwnForm>);
  expect(menu.shouldBlock('/app/profile')).toBe(false);
  const start = screen.getByLabelText('区間1 開始');
  fireEvent.change(start, { target: { value: '09:00' } });
  fireEvent.change(screen.getByLabelText(/勤務日（日本時間）/), { target: { value: '2026-06-29' } });
  expect(menu.hasPendingRecord()).toBe(true);
  mocks.confirm.mockResolvedValueOnce(false);
  await act(async () => { expect(menu.shouldBlock('/app/profile')).toBe(true); });
  expect(mocks.router.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: date + ' の操作に戻る' }));
  expect(screen.getByDisplayValue('09:00')).toBe(start);
  mocks.confirm.mockResolvedValueOnce(true);
  await act(async () => { menu.shouldBlock('/app/profile'); });
  expect(mocks.router.push).toHaveBeenCalledWith('/app/profile');
  const switchOrg = vi.fn();
  mocks.confirm.mockResolvedValueOnce(true);
  await act(async () => { menu.shouldBlock(switchOrg); unmount(); });
  expect(switchOrg).not.toHaveBeenCalled();
  expect(menu.hasPendingRecord()).toBe(false);
});

it('blocks all menu exits during review and keeps other independently edited cards protected', async () => {
  let finish!: (value: ExternalWorkActionResult) => void;
  const action = vi.fn(() => new Promise<ExternalWorkActionResult>(resolve => { finish = resolve; }));
  const { menu } = mount(['甲', '乙'].map((workerLabel, index) => {
    const data: ExternalWorkProjection = { id: '57200000-0000-4000-8000-00000000000' + (index + 1),
      kind: 'intervals', status: 'pending', reason: null,
      intervals: [{ startSecond: 32400, endSecond: 36000, contractOrder: 'earlier', scheduledStatus: 'scheduled' }] };
    return <ExternalWorkReviewerForm key={workerLabel} workerLabel={workerLabel} data={data} date={date} href={href} action={action}/>;
  }));
  for (const checkbox of screen.getAllByRole('checkbox')) fireEvent.click(checkbox);
  fireEvent.click(screen.getAllByRole('button', { name: 'この申告を確認済みにする' })[0]);
  const switchOrg = vi.fn();
  expect(menu.shouldBlock(switchOrg)).toBe(true);
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.toast).toHaveBeenCalledOnce();
  await act(async () => finish('unknown'));
  expect(menu.hasPendingRecord()).toBe(true);
  mocks.confirm.mockResolvedValueOnce(true);
  await act(async () => { menu.shouldBlock(switchOrg); });
  expect(switchOrg).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(menu.hasPendingRecord()).toBe(false);
  expect(action).toHaveBeenCalledOnce();
});
