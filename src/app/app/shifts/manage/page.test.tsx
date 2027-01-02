// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { ShiftCalendarViewer } from '@/components/shifts/ShiftCalendarViewer';
import type { ShiftFormModal } from '@/components/shifts/ShiftFormModal';
import { shiftReturnQuery } from '@/features/shifts/rulesNavigation';
import type { ShiftListItem, ShiftPatternData } from '@/features/shifts/types';
import type { useShiftData } from '@/hooks/useShiftData';
import { convertToCalendarEvents } from '@/utils/shiftHelper';

const state = vi.hoisted(() => ({
  orgId:'org-1',
  clients:[] as {id:string;name:string}[],
  masterStatus: 'success' as 'loading' | 'success' | 'error',
  countStatus: 'success' as 'loading' | 'success' | 'error',
  count: 0 as number | null,
  fetchCount: vi.fn(),
  shiftRead: 'ready' as 'loading' | 'failed' | 'ready',
  params: new URLSearchParams(), gotoDate: vi.fn(), push: vi.fn(), replace: vi.fn(),
  calendarReady: true,
  rows: [] as ShiftListItem[],
  patterns: [] as ShiftPatternData[],
  preview: vi.fn(), generate: vi.fn(),
  roster: [] as { id: string; name: string }[],
  manageStaff: true,
  view: 'all', create: 'all', edit: 'all', delete: 'all',
  dataOptions: null as Parameters<typeof useShiftData>[0] | null,
  pdf: vi.fn(), matrix: vi.fn(),
  calendar: null as ComponentProps<typeof ShiftCalendarViewer> | null,
  form: null as ComponentProps<typeof ShiftFormModal> | null,
  toast: vi.fn(), fetch: vi.fn(), fetchMaster: vi.fn(), progress: vi.fn(),
  time: vi.fn(), cancel: vi.fn(), remove: vi.fn(), update: vi.fn(),
  revert: vi.fn(),
}));
vi.mock('next/dynamic', () => ({
  default: (loader: () => unknown) => {
    if (String(loader).includes('ShiftCalendarViewer')) return (props: ComponentProps<typeof ShiftCalendarViewer>) => { state.calendar = props;
      if (props.calendarRef && state.calendarReady) Object.assign(props.calendarRef, { current: { getApi: () => ({ gotoDate: state.gotoDate, getDate: () => new Date(2026, 9, 1) }) } });
      return null; };
    if (String(loader).includes('ShiftFormModal')) return (props: ComponentProps<typeof ShiftFormModal>) => { state.form = props; return null; };
    return () => null;
  },
}));
vi.mock('next/navigation', () => {
  const router = { push: state.push, replace: state.replace };
  return { useRouter: () => router, useSearchParams: () => state.params };
});
vi.mock('@/context/WorkspaceContext', () => {
  const currentOrg = { get id(){return state.orgId}, effectivePermissions: { shifts: { get view() { return state.view; }, get edit() { return state.edit; }, get create() { return state.create; }, get delete() { return state.delete; } }, management: { organization: true, get staffs() { return state.manageStaff; } } } };
  return { useWorkspace: () => ({ currentOrg, userId: 'user-1', loading: false }) };
});
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/utils/shiftPdfExport', () => ({ downloadShiftPdf: state.pdf, downloadShiftMatrixPdf: state.matrix }));
vi.mock('@/app/actions/shift', () => ({
  updateShift: state.update, updateShiftTimeOnly: state.time,
  toggleCancelShift: state.cancel, deleteShift: state.remove,
  createShift: vi.fn(), createShiftPattern: vi.fn(), deleteShiftPattern: vi.fn(), updateShiftPattern: vi.fn(),
  generateShiftsForMonth: state.generate, previewShiftsForMonth: state.preview, deleteShiftsBatch: vi.fn(),
}));
vi.mock('@/hooks/useShiftData', () => ({
  useShiftData: (options: Parameters<typeof useShiftData>[0]) => { state.dataOptions = options; return ({
    rawShifts: state.rows, patterns: state.patterns, events: convertToCalendarEvents(state.rows), clients: state.clients, staffs: state.roster, currentStaffId: null,
    initialLoading: false, isFetching: state.shiftRead === 'loading',
    shiftListFailure: state.shiftRead === 'failed' ? { cause: new Error('read failed') } : null,
    unsyncedCount: state.count, masterDataStatus: state.masterStatus, unsyncedCountStatus: state.countStatus, fetchUnsyncedCount: state.fetchCount, setUnsyncedCount: vi.fn(),
    fetchData: state.fetch, fetchMasterData: state.fetchMaster,
  }); },
}));
vi.mock('@/hooks/useSyncProgress', () => ({
  useSyncProgress: () => ({
    syncProgress: null, setSyncProgress: state.progress,
    repairingFromBanner: false, resyncingCal: false, runUnsyncedSyncLoop: vi.fn(),
    handleRepairFromBanner: vi.fn(), handleForceResyncCalendar: vi.fn(),
  }),
}));

// The shared calendar rendering is exercised by real-browser Storybook.
// This page test checks the actual month selection/confirmation callbacks.
vi.mock('@/components/shifts/ShiftCalendarViewer', () => ({ ShiftCalendarViewer: () => null }));
import ShiftManagePage from './page';

beforeEach(async () => {
  vi.clearAllMocks();
  state.params = new URLSearchParams(); state.rows = []; state.patterns = [];state.orgId='org-1';state.clients=[];
  state.calendarReady = true;
  state.roster = []; state.manageStaff = true;
  state.shiftRead = 'ready';
  state.view = 'all'; state.create = 'all'; state.edit = 'all'; state.delete = 'all';
  state.masterStatus = 'success'; state.countStatus = 'success'; state.count = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const action of [state.time, state.cancel, state.remove, state.update]) action.mockResolvedValue({ ok: true, data: { success: true } });
  state.remove.mockResolvedValue({ ok: true, data: { success: true, deleted: 1, failed: 0 } });
  await act(async () => { render(<ShiftManagePage />); });
  state.fetch.mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const calendarShift = {
  id: 'shift-1', client_id: 'client-1', title: 'Synthetic', start_at: '2026-01-01T09:00:00Z',
  end_at: '2026-01-01T11:00:00Z', shift_staffs: [], status: 'published', cancel_reason: null,
  calendarRevision: 'b'.repeat(64),
};
it.each(['VERSION_CONFLICT', 'VALIDATION_ERROR'])('reverts %s and offers the correct next action', async code => {
  state.time.mockResolvedValue({ ok: false, error: { code, message: '勤務予定を確認してください。' } });
  await act(async () => {
    await state.calendar!.onEventResize!({ event: { extendedProps: { shiftId: calendarShift.id, shiftData: calendarShift },
      start: new Date('2026-01-01T09:00:00Z'), end: new Date('2026-01-01T10:00:00Z') }, revert: state.revert } as never);
  });
  expect(state.time).toHaveBeenCalledWith('shift-1', '2026-01-01T09:00:00.000Z', '2026-01-01T10:00:00.000Z',
    calendarShift.calendarRevision);
  expect(state.revert).toHaveBeenCalledOnce();
  expect(state.toast).toHaveBeenCalledWith('勤務予定を確認してください。', 'error');
  if (code === 'VERSION_CONFLICT') {
    expect(state.fetch).toHaveBeenCalledWith(true);
    expect(state.form!.open).toBe(false);
  } else {
    expect(state.form!.open).toBe(true);
    expect(state.form!.initialData).toMatchObject({ id: calendarShift.id });
  }
});
const cases = [
  { name: 'drag', action: state.time, run: () => state.calendar!.onEventDrop!({ event: { extendedProps: { shiftId: 'shift-1' }, start: new Date('2026-01-01T09:00:00Z'), end: new Date('2026-01-01T10:00:00Z') }, revert: state.revert } as never), success: 'シフト時間を調整しました' },
  { name: 'resize', action: state.time, run: () => state.calendar!.onEventResize!({ event: { extendedProps: { shiftId: 'shift-1' }, start: new Date('2026-01-01T09:00:00Z'), end: new Date('2026-01-01T10:00:00Z') }, revert: state.revert } as never), success: 'シフト時間を調整しました' },
  { name: 'cancel', action: state.cancel, run: () => state.form!.onToggleCancel!('shift-1', true, ''), success: 'シフトをお休みに設定しました' },
  { name: 'reopen', action: state.cancel, run: () => state.form!.onToggleCancel!('shift-1', false, ''), success: '通常予定に復元しました' },
  { name: 'delete', action: state.remove, run: () => state.form!.onDelete!('shift-1'), success: 'シフトを削除しました' },
  { name: 'save', action: state.update, run: () => state.form!.onSave({ organizationId: 'org-1', clientId: 'client-1', title: 'test', startAt: 'start', endAt: 'end' }, 'shift-1'), success: 'シフト情報を保存しました' },
];
describe.each(cases)('$name mutation UI', ({ name, action, run, success }) => {
  it('avoids success UI and preserves modal rejection or reverts calendar changes for a failed result', async () => {
    action.mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: 'シフトを更新できませんでした' } });
    await act(async () => {
      if (['delete', 'save', 'cancel', 'reopen'].includes(name)) await expect(run()).rejects.toThrow();
      else await run();
    });
    if (['delete', 'save', 'cancel', 'reopen'].includes(name)) {
      expect(state.toast).not.toHaveBeenCalled(); // The modal displays the propagated error.
    } else {
      expect(state.toast).toHaveBeenCalledTimes(1);
      expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error');
    }
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.revert).toHaveBeenCalledTimes(['drag', 'resize'].includes(name) ? 1 : 0);
    expect(state.progress).toHaveBeenLastCalledWith(null);
  });
  it('preserves success toast and refresh after a confirmed mutation', async () => {
    await act(async () => { await run(); });
    if (name === 'delete') expect(state.toast).toHaveBeenCalledWith(success, 'success');
    else expect(state.toast).toHaveBeenCalledWith(success);
    expect(state.fetch).toHaveBeenCalledWith(true);
    expect(state.revert).not.toHaveBeenCalled();
    expect(state.progress).toHaveBeenLastCalledWith(null);
  });
});

it('refreshes a deleted shift and warns instead of claiming Google deletion completed', async () => {
  state.remove.mockResolvedValue({ ok: true, data: { success: true, deleted: 1, failed: 1 } });
  await act(async () => { await state.form!.onDelete!('shift-1'); });
  expect(state.toast).toHaveBeenCalledWith('シフトを削除しました。Googleカレンダーへの反映に失敗しました。連携を確認して同期修復を実行してください。', 'warning');
  expect(state.toast).not.toHaveBeenCalledWith('シフトを削除しました', 'success');
  expect(state.fetch).toHaveBeenCalledWith(true);
  expect(state.progress).toHaveBeenLastCalledWith(null);
});

it.each(['loading', 'error'] as const)('blocks master-dependent creation and editing during %s while keeping browsing', async status => {
  state.masterStatus = status;
  cleanup();
  const view = render(<ShiftManagePage />);
  await act(async () => {});
  expect((screen.getByRole('button', { name: '単発シフトを追加' }) as HTMLButtonElement).disabled).toBe(true);
  expect(state.calendar!.editable).toBe(false);
  expect(state.calendar!.selectable).toBe(false);
  expect(state.form!.canSave).toBe(false);
  expect(state.calendar!.onEventClick).toBeDefined();
  await act(async () => {
    await expect(state.form!.onSave({ organizationId: 'org-1', clientId: 'client', title: 'title', startAt: 'start', endAt: 'end' })).rejects.toThrow('再取得');
  });
  expect(state.update).not.toHaveBeenCalled();
  if (status === 'error') {
    state.fetchMaster.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'マスタを再試行' }));
    expect(state.fetchMaster).toHaveBeenCalledTimes(1);
  }
  state.masterStatus = 'success';
  await act(async () => { view.rerender(<ShiftManagePage />); });
  expect((screen.getByRole('button', { name: '単発シフトを追加' }) as HTMLButtonElement).disabled).toBe(false);
  expect(state.calendar!.editable).toBe(true);
  expect(state.form!.canSave).toBe(true);
  expect(screen.queryByText(/新規作成・編集は再取得後/)).toBeNull();
});

it('shows count failure and retry without presenting a previous count as current', async () => {
  state.countStatus = 'error'; state.count = 7;
  cleanup();
  const view = render(<ShiftManagePage />);
  await act(async () => {});
  expect(screen.getByText(/同期状態は未確認/)).toBeDefined();
  expect(screen.queryByText(/Googleカレンダーと同期されていない予定が/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '未同期件数を再試行' }));
  expect(state.fetchCount).toHaveBeenCalledTimes(1);
  state.countStatus = 'success'; state.count = 0;
  await act(async () => { view.rerender(<ShiftManagePage />); });
  expect(screen.queryByText(/同期状態は未確認/)).toBeNull();
});

const shift: ShiftListItem = { id: 'shift-deep', organization_id: 'org-1', client_id: 'client-1', title: '訪問',
  start_at: '2026-12-05T09:00:00+09:00', end_at: '2026-12-05T10:00:00+09:00', status: 'published',
  cancel_reason: null, clients: { id: 'client-1', name: '利用者' }, shift_staffs: [], report_statuses: [] };

const staffId = '83800000-0000-4000-8000-000000000001';
it('uses the authorized staff id and original month, filters locally and opens the same shift for editing', async () => {
  cleanup();
  state.params = new URLSearchParams(`shiftTab=byStaff&calendarMonth=2026-12&from=staff&staff=${staffId}`);
  state.roster = [{ id: '83800000-0000-4000-8000-000000000002', name: '合成職員' }, { id: staffId, name: '合成職員' }];
  const assigned = { ...shift, shift_staffs: [{ staff_id: staffId, staffs: { name: '合成職員' } }] };
  state.rows = [assigned, { ...assigned, id: 'shift-other', clients: { id: 'other', name: '別名' } }];
  const view = render(<ShiftManagePage />);
  await act(async () => {});
  expect(state.dataOptions!.selectedStaffId).toBe(staffId);
  expect(state.calendar!.initialDate).toBe('2026-12-01');
  expect(state.calendar!.initialView).toBe('listMonth');
  expect(state.calendar!.editable).toBe(false);
  expect(screen.getByRole('link', { name: '職員情報に戻る' }).getAttribute('href'))
    .toBe(`/app/staff?staff=${staffId}&pane=work&month=2026-12`);
  expect(screen.getByText('2件の予定')).toBeDefined();
  state.fetch.mockClear();
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: '利用者　合成職員' } });
  expect(state.fetch).not.toHaveBeenCalled();
  expect(state.calendar!.events.map(e => e.id)).toEqual([assigned.id]);
  act(() => state.calendar!.onEventClick!({ event: state.calendar!.events[0], el: input } as never));
  const detail = screen.getByRole('region', { name: '予定の詳細' });
  expect(document.activeElement).toBe(detail);
  expect(detail.textContent).toContain('合成職員');
  fireEvent.click(screen.getByRole('button', { name: 'シフトを開く' }));
  expect(state.form!.open).toBe(true);
  expect(state.form!.initialData).toBe(assigned);
  act(() => state.form!.onClose());
  fireEvent.keyDown(detail, { key: 'Escape' });
  expect(document.activeElement).toBe(input);
  expect(screen.queryByRole('region', { name: '予定の詳細' })).toBeNull();
  state.shiftRead = 'failed';
  state.manageStaff = false;
  await act(async () => view.rerender(<ShiftManagePage />));
  expect(state.calendar!.events).toEqual([]);
  expect(screen.queryByRole('link', { name: '職員情報に戻る' })).toBeNull();
  expect(screen.queryByText(/件の予定/)).toBeNull();
});
it('returns a new staff-origin link to the exact selected authorized staff and month', async () => {
  cleanup();
  state.params = new URLSearchParams(`shiftTab=byStaff&calendarMonth=2026-12&from=staff&staff=${staffId}&originStaff=${staffId}&originMonth=2026-11`);
  state.roster = [{ id: staffId, name: '合成職員' }];
  const view = render(<ShiftManagePage />);
  await act(async () => {});
  expect(screen.getByRole('link', { name: '職員情報に戻る' }).getAttribute('href'))
    .toBe(`/app/staff?staff=${staffId}&pane=basic&month=2026-11`);
  // Malformed new origin must not silently fall back to another target/old return.
  state.params.set('originMonth', 'not-a-month');
  await act(async () => view.rerender(<ShiftManagePage />));
  expect(screen.queryByRole('link', { name: '職員情報に戻る' })).toBeNull();
});

it('moves the real calendar to the successfully generated month, not the prior viewing month', async () => {
  cleanup();
  state.params = new URLSearchParams('shiftTab=patterns&month=2026-12&calendarMonth=2026-09');
  state.patterns = [{ id: 'p', client_id: 'client', title: '合成予定', start_time: '09:00:00', end_time: '10:00:00',
    rrule: 'FREQ=WEEKLY;BYDAY=MO', clients: null, shift_pattern_staffs: [] }];
  state.preview.mockResolvedValue({ ok: true, data: { total: 1, details: [{ title: '合成予定', count: 1, isOvernight: false }],
    occurrences: [{ key: 'p::2026-12-07', day: '2026-12-07', title: '合成予定',
      startAt: '2026-12-07T00:00:00.000Z', endAt: '2026-12-07T01:00:00.000Z', isOvernight: false }] } });
  state.generate.mockResolvedValue({ ok: true, data: { count: 1, updated: 0, skipped: 0, failed: 0 } });
  render(<ShiftManagePage />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '展開プレビュー' })); });
  expect(state.generate).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '確定してカレンダーに展開' })); });
  expect(state.generate).toHaveBeenCalledExactlyOnceWith('org-1', '2026-12');
  expect(state.calendar!.initialDate).toBe('2026-12-01');
  expect(state.dataOptions!.activeTab).toBe('fullCalendar');
});
it.each([staffId, 'all', 'invalid', staffId + '&staff=' + staffId])('does not widen an unavailable staff link (%s)', async value => {
  cleanup();
  state.params = new URLSearchParams('shiftTab=byStaff&from=staff&staff=' + value);
  await act(async () => { render(<ShiftManagePage />); });
  expect(state.fetch).not.toHaveBeenCalled();
  expect(screen.getByText(/指定された職員/)).toBeDefined();
  expect(screen.queryByRole('link', { name: '職員情報に戻る' })).toBeNull();
  expect(screen.queryByRole('button', { name: '全体マトリックスPDF' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '全員を表示' }));
  expect(state.dataOptions!.selectedStaffId).toBe('all');
  expect(state.fetch).toHaveBeenCalled();
});

it('navigates the start deep link, opens shiftId when fetched and handles it only once', async () => {
  cleanup(); state.params = new URLSearchParams('shiftId=shift-deep&start=2026-12-05&month=2026-12&shiftTab=patterns&calendarMonth=2026-09');
  const view = render(<ShiftManagePage />); await act(async () => {});
  expect(state.calendar!.initialDate).toBe('2026-12-01');
  expect(state.gotoDate).toHaveBeenCalledWith(new Date(2026, 11, 5));
  expect(state.form!.open).toBe(false);
  state.rows = [shift];
  await act(async () => { view.rerender(<ShiftManagePage />); });
  expect(state.form!.open).toBe(true); expect(state.form!.initialData).toEqual(shift);
  act(() => state.form!.onClose());
  await act(async () => { view.rerender(<ShiftManagePage />); });
  expect(state.form!.open).toBe(false);
  fireEvent.click(screen.getByRole('tab', { name: '基本パターン(ひな形)' })); await act(async () => {});
  expect(screen.getByDisplayValue('2026-12')).toBeDefined();
});
it('reads the linked shift month before a lazy calendar mounts, ignoring unrelated month parameters', async () => {
  cleanup();
  state.calendarReady = false;
  state.params = new URLSearchParams('shiftId=shift-deep&start=2026-11-09T02%3A00%3A00.000Z&calendarMonth=2026-09&month=2027-01');
  const view = render(<ShiftManagePage />);
  await act(async () => {});
  expect(state.fetch).toHaveBeenCalledWith(true, { start: new Date(2026, 10, 1), end: new Date(2026, 11, 1) });
  expect(state.gotoDate).not.toHaveBeenCalled();
  expect(state.calendar!.initialDate).toBe('2026-11-01');
  const linked = { ...shift, start_at: '2026-11-09T02:00:00.000Z', end_at: '2026-11-09T03:00:00.000Z' };
  state.rows = [linked];
  await act(async () => view.rerender(<ShiftManagePage />));
  expect(state.form!.initialData).toBe(linked);
  expect(state.form!.open).toBe(true);
  state.calendarReady = true;
  await act(async () => view.rerender(<ShiftManagePage />));
  const range = { start: new Date(2026, 10, 1), end: new Date(2026, 11, 13) };
  act(() => state.calendar!.onDatesSet!(range as never));
  expect(state.fetch).toHaveBeenLastCalledWith(true, range);
});

it.each(['start=2026-02-31', 'start=invalid', 'start=2026-11-01&start=2026-10-01', 'start=2026-11-01&shiftId=ambiguous'])(
  'ignores invalid or ambiguous shift dates without borrowing calendarMonth (%s)', async query => {
    cleanup();
    state.params = new URLSearchParams('shiftId=shift-deep&calendarMonth=2026-09&' + query);
    await act(async () => { render(<ShiftManagePage />); });
    expect(state.calendar!.initialDate).toBeUndefined();
    expect(state.gotoDate).not.toHaveBeenCalled();
  });

it('preserves calendar month range fetching and resets initialization after the pattern tab', async () => {
  const range = { start: new Date('2026-12-01'), end: new Date('2027-01-01') };
  await act(async () => { state.calendar!.onDatesSet!(range as never); });
  expect(state.fetch).not.toHaveBeenCalled();
  await act(async () => { state.calendar!.onDatesSet!(range as never); });
  expect(state.fetch).toHaveBeenLastCalledWith(true, range);
  fireEvent.click(screen.getByRole('tab', { name: '基本パターン(ひな形)' })); await act(async () => {});
  fireEvent.click(screen.getByRole('tab', { name: '全体カレンダー' })); await act(async () => {});
  state.fetch.mockClear();
  await act(async () => { state.calendar!.onDatesSet!(range as never); }); expect(state.fetch).not.toHaveBeenCalled();
});
it.each(['byStaff', 'byClient'])('keeps the selected month across a boundary week in %s', async tab => {
  cleanup();
  state.params = new URLSearchParams('shiftTab=' + tab + '&calendarMonth=2027-01');
  await act(async () => { render(<ShiftManagePage />); });
  const month = screen.getByLabelText('表示月') as HTMLInputElement;
  const week = (start: Date, anchor: Date) => {
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    act(() => state.calendar!.onDatesSet!({
      start, end, view: { type: 'timeGridWeek', currentStart: start, calendar: { getDate: () => anchor } },
    } as never));
    expect(state.fetch).toHaveBeenLastCalledWith(true, { start, end });
  };
  week(new Date(2026, 11, 27), new Date(2027, 0, 1));
  expect(month.value).toBe('2027-01');
  fireEvent.change(month, { target: { value: '2027-02' } });
  expect(state.gotoDate).toHaveBeenCalledWith('2027-02-01');
  week(new Date(2027, 0, 31), new Date(2027, 1, 1));
  expect(month.value).toBe('2027-02');
  week(new Date(2027, 1, 7), new Date(2027, 1, 7));
  expect(month.value).toBe('2027-02');
  week(new Date(2027, 0, 31), new Date(2027, 0, 31));
  expect(month.value).toBe('2027-01');
  // Moving to the 1st within the same visible week does not emit another datesSet.
  fireEvent.change(month, { target: { value: '2027-02' } });
  expect(month.value).toBe('2027-02');
  fireEvent.click(screen.getByRole('tab', { name: '全体カレンダー' }));
  await act(async () => {});
  expect(state.calendar!.initialDate).toBe('2027-02-01');
});

it('connects staff and client filter selections to fetching and preserves PDF action visibility', async () => {
  fireEvent.click(screen.getByRole('tab', { name: 'スタッフ別' })); await act(async () => {});
  expect(state.dataOptions!.activeTab).toBe('byStaff');
  expect(screen.getByRole('combobox', { name: 'スタッフを選択' })).toBeDefined();
  expect(screen.getByRole('button', { name: '全体マトリックスPDF' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: '全体マトリックスPDF' })); await act(async () => {});
  expect(state.matrix).toHaveBeenCalledWith(expect.objectContaining({ rawShifts: state.rows }));
  fireEvent.click(screen.getByRole('tab', { name: '利用者別' })); await act(async () => {});
  expect(state.dataOptions!.activeTab).toBe('byClient');
  expect(screen.getByRole('combobox', { name: '利用者を選択' })).toBeDefined();
  expect(screen.queryByRole('button', { name: '全体マトリックスPDF' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '表示中の形式でPDF出力' })); await act(async () => {});
  expect(state.pdf).toHaveBeenCalledWith(expect.objectContaining({ activeTab: 'byClient', selectedClientId: 'all' }));
});
it.each(['dayGridMonth', 'listMonth'])('offers the full matrix again once %s has loaded after a week', async type => {
  cleanup();
  state.params = new URLSearchParams('shiftTab=byStaff&calendarMonth=2027-01');
  const { rerender } = render(<ShiftManagePage />);
  const anchor = new Date(2027, 0, 1);
  const show = (type: string, start: Date, end: Date) => act(() => state.calendar!.onDatesSet!({
    start, end, view: { type, currentStart: start, calendar: { getDate: () => anchor } },
  } as never));
  show('timeGridWeek', new Date(2026, 11, 27), new Date(2027, 0, 3));
  const target = screen.getByRole('button', { name: '全体マトリックスPDF（月間・リストで出力）' });
  expect(target.hasAttribute('disabled')).toBe(true);
  fireEvent.click(target);
  expect(state.matrix).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '表示中の形式でPDF出力' })); });
  expect(state.pdf).toHaveBeenCalledOnce();
  state.shiftRead = 'loading';
  show(type, anchor, new Date(2027, 1, 1));
  expect(screen.getByRole('button', { name: '全体マトリックスPDF' }).hasAttribute('disabled')).toBe(true);
  state.shiftRead = 'ready';
  rerender(<ShiftManagePage />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '全体マトリックスPDF' })); });
  expect(state.matrix).toHaveBeenCalledOnce();
});

it('blocks both PDFs until the restored staff calendar finishes a successful read', async () => {
  cleanup();
  state.params = new URLSearchParams('shiftTab=byStaff&calendarMonth=2026-10');
  state.rows = [shift];
  state.shiftRead = 'loading';
  const { rerender } = render(<ShiftManagePage />);
  const buttons = () => ['全体マトリックスPDF', '表示中の形式でPDF出力']
    .map(name => screen.getByRole('button', { name }));
  for (const status of ['loading', 'failed'] as const) {
    state.shiftRead = status;
    rerender(<ShiftManagePage />);
    for (const button of buttons()) {
      expect(button.hasAttribute('disabled')).toBe(true);
      fireEvent.click(button);
    }
    expect(state.matrix).not.toHaveBeenCalled();
    expect(state.pdf).not.toHaveBeenCalled();
  }
  state.shiftRead = 'ready';
  state.rows = [];
  rerender(<ShiftManagePage />);
  for (const button of buttons()) {
    expect(button.hasAttribute('disabled')).toBe(false);
    await act(async () => { fireEvent.click(button); });
  }
  expect(state.matrix).toHaveBeenCalledWith(expect.objectContaining({ rawShifts: [] }));
  expect(state.pdf).toHaveBeenCalledOnce();
});
it('maintains permission-based edit and delete routes while redirecting restricted viewers', async () => {
  state.params = new URLSearchParams('shiftTab=byStaff&month=2026-03');
  state.view = 'assigned'; state.create = 'none'; state.edit = 'none'; state.delete = 'none';
  cleanup(); render(<ShiftManagePage />); await act(async () => {});
  expect(state.replace).toHaveBeenCalledWith('/app/shifts/my');
  expect(state.fetch).not.toHaveBeenCalled();
  expect(screen.queryByRole('tab', { name: '全体カレンダー' })).toBeNull();
  expect(screen.queryByRole('button', { name: '単発シフトを追加' })).toBeNull();
  expect(state.calendar!.editable).toBe(false); expect(state.calendar!.selectable).toBe(false);
  expect(state.form!.onDelete).toBeUndefined(); expect(state.form!.onToggleCancel).toBeUndefined();
});

it('keeps the open modal after save and delete rejection', async () => {
  act(() => state.calendar!.onEventClick!({ event: { extendedProps: { shiftData: shift } } } as never));
  expect(state.form!.open).toBe(true);
  const failure = { ok: false, error: { code: 'FORBIDDEN', message: '更新できません' } };
  state.update.mockResolvedValue(failure); state.remove.mockResolvedValue(failure);
  await act(async () => {
    await expect(state.form!.onSave({ organizationId: 'org-1', clientId: 'client-1', title: '', startAt: '', endAt: '' }, shift.id)).rejects.toThrow();
  });
  expect(state.form!.open).toBe(true); expect(state.form!.initialData?.id).toBe(shift.id);
  await act(async () => { await expect(state.form!.onDelete!(shift.id)).rejects.toThrow(); });
  expect(state.form!.open).toBe(true); expect(state.form!.initialData?.id).toBe(shift.id);
});


it('keeps the shift and segment for entry and only attaches the allowed display context', async () => {
  cleanup();
  state.params = new URLSearchParams('month=2027-02&shiftTab=byClient&staffId=staff-secret&returnTo=https://example.invalid');
  await act(async () => { render(<ShiftManagePage />); });
  act(() => state.form!.onCreateRecord!({ id: 'shift-a', client_id: 'client-a' } as ShiftListItem, 'segment-a'));
  const entry = new URL(state.push.mock.calls[0][0], 'https://example.test');
  expect(entry.pathname).toBe('/app/record/client-a');
  expect(Object.fromEntries(entry.searchParams)).toEqual({
    shiftId: 'shift-a', segmentId: 'segment-a', draftKey: expect.any(String),
    shiftTab: 'byClient', month: '2027-02', calendarMonth: '2026-10',
  });
});

it('returns from the rules page to the staff calendar without copying person identifiers', async () => {
  cleanup();
  state.params = new URLSearchParams('month=2027-02&clientId=client-secret&staffId=staff-secret');
  await act(async () => { render(<ShiftManagePage />); });
  fireEvent.click(screen.getByRole('tab', { name: 'スタッフ別' }));
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: '勤務・記録ルール' }));
  expect(state.push).toHaveBeenCalledWith('/app/settings?tab=rules&shiftTab=byStaff&month=2027-02&calendarMonth=2026-10');
  const settings = new URL(state.push.mock.calls[0][0], 'https://example.test');
  cleanup();
  state.params = new URLSearchParams(shiftReturnQuery(settings.searchParams));
  await act(async () => { render(<ShiftManagePage />); });
  expect(state.dataOptions!.activeTab).toBe('byStaff');
  expect(state.dataOptions!.selectedStaffId).toBe('all');
  expect(state.calendar!.initialDate).toBe('2026-10-01');
  const range = { start: new Date(2026, 8, 27), end: new Date(2026, 10, 8) };
  await act(async () => { state.calendar!.onDatesSet!(range as never); });
  expect(state.fetch).toHaveBeenLastCalledWith(true, range);
  fireEvent.click(screen.getByRole('tab', { name: '基本パターン(ひな形)' }));
  await act(async () => {});
  expect(screen.getByDisplayValue('2027-02')).toBeDefined();
});

it('opens the pattern tab at the validated generation month', async () => {
  cleanup();
  state.params = new URLSearchParams('shiftTab=patterns&month=2027-01');
  await act(async () => { render(<ShiftManagePage />); });
  expect(state.dataOptions!.activeTab).toBe('patterns');
  expect(screen.getByDisplayValue('2027-01')).toBeDefined();
  expect(state.form!.open).toBe(false);
});

it('rejects ambiguous or unknown origins and strips untrusted return parameters', () => {
  for (const value of ['shiftTab=//example.test', 'shiftTab=myShift', 'shiftTab=patterns&shiftTab=byClient', 'tab=rules']) {
    expect(shiftReturnQuery(new URLSearchParams(value))).toBeUndefined();
  }
  expect(shiftReturnQuery(new URLSearchParams(
    'shiftTab=byClient&month=2026-13&calendarMonth=2026-12&calendarMonth=2027-01&returnTo=https://example.test&clientId=secret',
  ))).toBe('shiftTab=byClient');
});

it('MCP org handoff refuses another workspace before any shift data query',async()=>{
 cleanup();state.fetch.mockClear();state.fetchMaster.mockClear();
 state.params=new URLSearchParams('mcpOrg=00000000-0000-4000-8000-000000000009&calendarMonth=2027-01');
 await act(async()=>{render(<ShiftManagePage/>)});
 expect(screen.getByText(/現在の事業所のシフトは取得しません/)).toBeTruthy();
 expect(state.fetch).not.toHaveBeenCalled();expect(state.fetchMaster).not.toHaveBeenCalled();
});
it('retains same-scope candidate in the exact selected Web edit modal without changing data',async()=>{
 cleanup();state.orgId='00000000-0000-4000-8000-000000000001';
 const client='00000000-0000-4000-8000-000000000002',staff='00000000-0000-4000-8000-000000000003',id='00000000-0000-4000-8000-000000000004';
 state.clients=[{id:client,name:'合成利用者'}];state.roster=[{id:staff,name:'合成担当者'}];
 state.rows=[{...calendarShift,id,client_id:client}] as unknown as ShiftListItem[];
 state.params=new URLSearchParams({mcpOrg:state.orgId,shiftId:id,start:'2026-01-01',candidateClient:client,candidateStaff:staff,candidateStart:'2026-01-01T14:00:00+09:00',candidateEnd:'2026-01-01T16:00:00+09:00'});
 await act(async()=>{render(<ShiftManagePage/>)});
 expect(state.form?.initialData?.id).toBe(id);
 expect(state.form?.candidateNotice).toContain('合成利用者／合成担当者');
 expect(state.update).not.toHaveBeenCalled();
});
