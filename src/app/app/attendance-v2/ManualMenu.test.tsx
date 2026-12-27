// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRecordMenuGuard, RecordMenuGuardContext } from '@/context/RecordMenuGuard';
import OwnTemplate from './me/manual/[workDate]/template';
import ReviewTemplate from './initial-reviews/[caseId]/template';
import { ManualOwnEntryPanel } from './me/manual/ManualOwnEntryPanel';
import { ManualInitialReviewView } from './initial-reviews/ManualInitialReviewView';
import { ManualCorrectionPanel } from './ManualCorrectionPanel';

const mocks = vi.hoisted(() => ({ router: { push: vi.fn() }, confirm: vi.fn(), toast: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const workDate = '2026-06-30';
const readbackHref = '/app/attendance-v2/me/manual/' + workDate;
const rows = [{ kind: 'work' as const, from: '09:00:00', until: '10:00:00' }];
function mount(children: React.ReactNode) {
  const menu = createRecordMenuGuard();
  const page = render(<RecordMenuGuardContext.Provider value={menu}>{children}</RecordMenuGuardContext.Provider>);
  return { menu, ...page };
}

it('keeps a manual draft after cancellation and releases the menu when edits are reversed', async () => {
  const { menu } = mount(<OwnTemplate>
    <ManualOwnEntryPanel workDate={workDate} state="ready" readbackHref={readbackHref} submitAction={vi.fn()} />
  </OwnTemplate>);
  expect(menu.shouldBlock('/app/profile')).toBe(false);
  const field = screen.getByLabelText(/1：勤務の開始/);
  fireEvent.change(field, { target: { value: '09:00:01' } });
  mocks.confirm.mockResolvedValueOnce(false);
  await act(async () => { expect(menu.shouldBlock('/app/profile')).toBe(true); });
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('09:00:01')).toBe(field);
  fireEvent.change(field, { target: { value: '' } });
  expect(menu.hasPendingRecord()).toBe(false);
});

it('guards the amendment reason without treating approved values as edits', async () => {
  const { menu } = mount(<OwnTemplate>
    <ManualCorrectionPanel view={{ workDate, state: 'remanded', previousApprovedSeconds: 7200, proposedSeconds: 3600,
      reason: '合成理由', canSubmit: true, canWithdraw: false, canReview: false, workerLabel: null,
      heldForReseal: false, rows }} action={vi.fn()} href={readbackHref + '/revision'} back={readbackHref} />
  </OwnTemplate>);
  expect(menu.hasPendingRecord()).toBe(false);
  fireEvent.change(screen.getByRole('textbox', { name: '訂正理由' }), { target: { value: '合成訂正' } });
  const switchOrg = vi.fn();
  mocks.confirm.mockResolvedValueOnce(true);
  await act(async () => { expect(menu.shouldBlock(switchOrg)).toBe(true); });
  expect(switchOrg).toHaveBeenCalledOnce();
});

it('blocks departure during review submission and releases the menu on completion', async () => {
  let finish!: (result: 'remanded') => void;
  const submit = vi.fn(() => new Promise<'remanded'>(resolve => { finish = resolve; }));
  const { menu } = mount(<ReviewTemplate>
    <ManualInitialReviewView record={{ workDate, workerLabel: '合成職員', workedSeconds: 3600,
      decisionState: 'pending', intervals: rows }} submit={submit} readbackHref="/app/attendance-v2/initial-reviews" />
  </ReviewTemplate>);
  fireEvent.click(screen.getByRole('button', { name: '差し戻す' }));
  fireEvent.change(screen.getByRole('textbox', { name: '差し戻し理由' }), { target: { value: '合成理由' } });
  expect(menu.hasPendingRecord()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '差し戻しを確定' }));
  expect(menu.shouldBlock('/app/profile')).toBe(true);
  expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('勤務審査'), 'warning');
  expect(mocks.confirm).not.toHaveBeenCalled();
  await act(async () => finish('remanded'));
  expect(menu.hasPendingRecord()).toBe(false);
  expect(submit).toHaveBeenCalledOnce();
});
