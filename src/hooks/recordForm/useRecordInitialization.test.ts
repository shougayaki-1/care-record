// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workspace } from '@/context/WorkspaceContext';
import { useRecordInitialization } from './useRecordInitialization';

const mock = vi.hoisted(() => ({
  router: { replace: vi.fn() }, toast: { showToast: vi.fn() },
  shift: vi.fn(), rows: vi.fn(), base: vi.fn(), report: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => mock.router }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => mock.toast }));
vi.mock('./loadRecordData', () => ({ loadRecordBaseData: mock.base, loadExistingRecord: mock.report }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => ({
      select() { return this; },
      eq() { return this; },
      single: table === 'shifts' ? mock.shift : undefined,
      is() { return this; },
      limit: table === 'reports' ? mock.rows : undefined,
      maybeSingle: table === 'reports' ? mock.rows : undefined,
    }),
  },
}));

const shift = {
  start_at: new Date(2026, 2, 31, 23).toISOString(), end_at: new Date(2026, 3, 1, 2).toISOString(),
  client_id: 'client', shift_segments: [], shift_staffs: [],
};
const first = { id: 'first', start_at: shift.start_at, segment_id: null };
const second = { id: 'second', start_at: new Date(2026, 3, 1).toISOString(), segment_id: null };

function openSecond(requestedPart: string | null = 'part2', paramReportId: string | null = null, segmentId: string | null = null) {
  const options = {
    recordScopeKey: 'scope', currentOrg: { id: 'org' } as Workspace, wsLoading: false, userId: 'user',
    clientId: 'client', paramReportId, shiftId: 'shift', segmentId, requestedPart,
    draftKey: 'key', uiLoading: false, contentVersionRef: { current: 0 },
    applyForm: vi.fn(), applyUi: vi.fn(), applyShift: vi.fn(), reset: vi.fn(),
    formatDatetimeLocal: vi.fn(), setupTimeForPart: vi.fn(), applySegmentDefaults: vi.fn(),
  };
  return { options, ...renderHook(() => useRecordInitialization(options)) };
}

describe('month part URL initialization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.shift.mockResolvedValue({ data: shift, error: null });
    mock.base.mockResolvedValue({ selectableStaffs: [] });
  });
  afterEach(cleanup);

  const ordinary = { ...shift, end_at: second.start_at };
  const segment = { id: 'segment', start_at: ordinary.start_at, end_at: ordinary.end_at };

  it.each([
    { data: { ...ordinary, client_id: 'other' }, segmentId: null },
    { data: { ...ordinary, client_id: 'other', shift_segments: [segment] }, segmentId: 'segment' },
    { data: { ...ordinary, shift_segments: [segment] }, segmentId: 'foreign' },
    { data: ordinary, segmentId: 'missing' },
    { data: { ...ordinary, shift_segments: null }, segmentId: null },
  ])('does not look up a report for a mismatched shift or segment ($segmentId)', async ({ data, segmentId }) => {
    mock.shift.mockResolvedValue({ data, error: null });
    const { result, options } = openSecond(null, null, segmentId);
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.readyLoad).toBeNull();
    expect(mock.rows).not.toHaveBeenCalled();
    expect(options.applySegmentDefaults).not.toHaveBeenCalled();
    expect(mock.router.replace).not.toHaveBeenCalled();
    expect(mock.base).not.toHaveBeenCalled();
  });

  it.each([null, 'segment'])('rechecks the shift after a failed segment lookup (%s)', async segmentId => {
    mock.shift.mockResolvedValue({ data: { ...ordinary, shift_segments: [segment] }, error: null });
    mock.rows.mockResolvedValueOnce({ data: null, error: { code: 'PGRST116' } })
      .mockResolvedValueOnce({ data: null, error: null });
    const { result, options } = openSecond(null, null, segmentId);
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.readyLoad).toBeNull();
    expect(mock.router.replace).not.toHaveBeenCalled();
    expect(options.applySegmentDefaults).not.toHaveBeenCalled();
    expect(mock.base).not.toHaveBeenCalled();
    act(() => result.current.retryLoad());
    if (segmentId === null) {
      await waitFor(() => expect(mock.router.replace).toHaveBeenCalledExactlyOnceWith(
        '/app/record/client?shiftId=shift&segmentId=segment&draftKey=key'));
      expect(mock.base).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(result.current.readyLoad).toMatchObject({ reportId: null }));
      expect(options.applySegmentDefaults).toHaveBeenCalledExactlyOnceWith(segment);
      expect(mock.base).toHaveBeenCalledOnce();
    }
    expect(mock.shift).toHaveBeenCalledTimes(2);
    expect(mock.rows).toHaveBeenCalledTimes(2);
  });

  it.each([null, 'existing'])('rejects a different segment in the loaded report (%s)', async reportId => {
    mock.shift.mockResolvedValue({ data: { ...ordinary, shift_segments: [segment] }, error: null });
    mock.rows.mockResolvedValue({ data: { id: 'existing' }, error: null });
    mock.report.mockResolvedValue({ reportId: 'existing', shiftId: 'shift', segmentId: 'other',
      form: { actualStaffs: [] }, legacyNames: [], version: 1, status: 'draft' });
    const { result, options } = openSecond(null, reportId, 'segment');
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.readyLoad).toBeNull();
    expect(options.contentVersionRef.current).toBe(0);
    expect(mock.report).toHaveBeenCalledOnce();
  });

  it('opens a new second portion even when there is already a first report', async () => {
    mock.rows.mockResolvedValue({ data: [first], error: null });
    const { result, options } = openSecond();
    await waitFor(() => expect(result.current.readyLoad).toMatchObject({ reportId: null, shiftId: 'shift' }));
    expect(options.setupTimeForPart).toHaveBeenCalledExactlyOnceWith('part2', shift.start_at, shift.end_at);
    expect(options.applyForm).toHaveBeenCalledWith({ selectedPart: 'part2' });
    expect(mock.shift).toHaveBeenCalledOnce();
    expect(mock.rows).toHaveBeenCalledExactlyOnceWith(3);
    expect(mock.base).toHaveBeenCalledOnce();
    expect(mock.router.replace).not.toHaveBeenCalled();
  });

  it('waits for the canonical route to load and audit an existing second report', async () => {
    mock.rows.mockResolvedValue({ data: [first, second], error: null });
    const { result } = openSecond();
    await waitFor(() => expect(mock.router.replace).toHaveBeenCalledExactlyOnceWith(
      '/app/record/client?reportId=second&shiftId=shift&part=part2&draftKey=key'));
    expect(result.current.loading).toBe(true);
    expect(mock.report).not.toHaveBeenCalled();
    expect(mock.base).not.toHaveBeenCalled();
  });

  it('stops when a shift ending at midnight has an ambiguous single report lookup', async () => {
    mock.shift.mockResolvedValue({ data: { ...shift, end_at: second.start_at } });
    mock.rows.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
    const { result } = openSecond(null);
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.readyLoad).toBeNull();
    expect(mock.base).not.toHaveBeenCalled();
  });

  it('does not attach an unrelated URL shift to the saved report', async () => {
    mock.report.mockResolvedValue({ reportId: 'second', shiftId: 'other', form: {} });
    const { result } = openSecond(null, 'second');
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.readyLoad).toBeNull();
    expect(mock.rows).not.toHaveBeenCalled();
  });

  it.each(['segments', 'duplicate', 'error', 'client'])('blocks a new form on %s', async reason => {
    if (reason === 'segments') mock.shift.mockResolvedValue({ data: { ...shift, shift_segments: [{ id: 'segment' }] } });
    if (reason === 'client') mock.shift.mockResolvedValue({ data: { ...shift, client_id: 'other' } });
    mock.rows.mockResolvedValue({ data: reason === 'duplicate' ? [second, second] : [], error: reason === 'error' ? {} : null });
    const { result, options } = openSecond();
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.readyLoad).toBeNull();
    expect(mock.router.replace).not.toHaveBeenCalled();
    expect(options.setupTimeForPart).not.toHaveBeenCalled();
  });
});
