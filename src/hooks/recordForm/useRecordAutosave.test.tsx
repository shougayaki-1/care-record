// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discardReportAutosave, loadReportAutosave, saveReportAutosave } from '@/app/actions/reports';
import { useRecordAutosave, type RecordAutosaveValues } from './useRecordAutosave';

vi.mock('@/app/actions/reports', () => ({
  loadReportAutosave: vi.fn(),
  saveReportAutosave: vi.fn(),
  discardReportAutosave: vi.fn(),
}));
const { showToast } = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast }) }));

function deferred<T>() {
  let reject!: (error: Error) => void;
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const identity = { client_id: 'client', report_id: 'report' };
const values: RecordAutosaveValues = {
  answers: { note: 'draft' }, selectedHelpers: ['Staff'],
  actualStaffs: [{ staff_id: 'staff', staff_role_id: null }], actualServiceTypeId: '',
  startDateTime: '2026-10-22T10:00', endDateTime: '2026-10-22T11:00',
  serviceTime: '1', travelTime: '0', travelExpenses: {},
};
const options = () => ({
  scopeKey: 'user:org:client:report:draft', organizationId: 'org', clientId: 'client',
  reportId: 'report', draftKey: 'draft', loading: false, isDirty: false,
  submitting: false, status: 'draft' as const, values, restore: vi.fn(),
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.mocked(loadReportAutosave).mockReset().mockResolvedValue({ ok: true, data: null });
  vi.mocked(saveReportAutosave).mockReset().mockResolvedValue({ ok: true, data: { saved: true, stale: false, savedAt: null } });
  vi.mocked(discardReportAutosave).mockReset().mockResolvedValue({ ok: true, data: { success: true } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('record autosave lifecycle', () => {
  it('accepts external prefill only after verifying an empty personal draft', async () => {
    const saved=deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
    vi.mocked(loadReportAutosave).mockReturnValueOnce(saved.promise);
    const {result}=renderHook(useRecordAutosave,{initialProps:options()});
    expect(result.current.canAcceptExternalPrefill()).toBe(false);
    await act(async()=>saved.resolve({ok:true,data:null}));
    expect(result.current.canAcceptExternalPrefill()).toBe(true);
  });

  it('does not allow external prefill over a restored personal draft', async () => {
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({ok:true,data:{...identity,payload:values,autosave_revision:1}});
    const {result}=renderHook(useRecordAutosave,{initialProps:options()});
    await act(async()=>{});
    expect(result.current.canAcceptExternalPrefill()).toBe(false);
  });

  it('restores only after body loading and continues the saved revision', async () => {
    const saved = deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
    vi.mocked(loadReportAutosave).mockReturnValue(saved.promise);
    const props = options();
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: { ...props, loading: true } });
    expect(loadReportAutosave).not.toHaveBeenCalled();
    rerender(props);
    await act(async () => { saved.resolve({ ok: true, data: { ...identity, payload: values, autosave_revision: 7 } }); });
    expect(props.restore).toHaveBeenCalledWith(values);
    expect(showToast).toHaveBeenCalledWith('入力途中の内容を復元しました', 'info');
    expect(result.current.autosaveState).toBe('saved');
    rerender({ ...props, isDirty: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).not.toHaveBeenCalled();
    const edited = { ...values, serviceTime: '1.5' };
    rerender({ ...props, isDirty: true, values: edited });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).toHaveBeenCalledWith(expect.objectContaining({ autosaveRevision: 8, payload: edited }));
    expect(loadReportAutosave).toHaveBeenCalledTimes(1);
  });

  it.each([{}, { actualStaffs: [null] }, { selectedHelpers: 'wrong' }, { serviceTime: [] }])(
    'keeps a malformed draft intact instead of treating it as an empty form %j', async payload => {
      const props = options();
      vi.mocked(loadReportAutosave).mockResolvedValueOnce({
        ok: true, data: { ...identity, payload, autosave_revision: 4 },
      });
      const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
      await act(async () => {});
      expect(result.current.autosaveState).toBe('stopped');
      expect(props.restore).not.toHaveBeenCalled();
      rerender({ ...props, isDirty: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      await act(async () => result.current.discardCommittedAutosave());
      expect(saveReportAutosave).not.toHaveBeenCalled();
      expect(discardReportAutosave).not.toHaveBeenCalled();
    });

  it.each([1, null, undefined])('protects a revised report from a draft with base %s', async base => {
    const props = { ...options(), contentVersionRef: { current: 2 } };
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({
      ok: true, data: { ...identity, payload: { answers: values.answers }, autosave_revision: 4, base_content_revision: base },
    });
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    expect(result.current.autosaveState).toBe('stopped');
    rerender({ ...props, isDirty: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    await expect(result.current.preserveDraft()).resolves.toBe(false);
    await act(async () => result.current.discardCommittedAutosave());
    expect(props.restore).not.toHaveBeenCalled();
    expect(discardReportAutosave).not.toHaveBeenCalled();
    expect(saveReportAutosave).not.toHaveBeenCalled();
  });

  it.each([[1, null], [2, 2]] as const)('allows report revision %s to use its compatible base %s', async (current, base) => {
    const props = { ...options(), contentVersionRef: { current } };
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({
      ok: true, data: { ...identity, payload: values, autosave_revision: 1, base_content_revision: base },
    });
    const { result } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    expect(result.current.autosaveState).toBe('saved');
    expect(props.restore).toHaveBeenCalledExactlyOnceWith(values);
  });

  it('waits for the existing request during navigation and records the actual base revision once', async () => {
    const pending = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
    vi.mocked(saveReportAutosave).mockReturnValueOnce(pending.promise);
    const props = { ...options(), isDirty: true, contentVersionRef: { current: 3 } };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    const preserved = result.current.preserveDraft();
    rerender({ ...props, submitting: true });
    await act(async () => { pending.resolve({ ok: true, data: { saved: true, stale: false, savedAt: null } }); });
    await expect(preserved).resolves.toBe(true);
    rerender(props);
    await act(async () => { await vi.advanceTimersByTimeAsync(6500); });
    expect(saveReportAutosave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      draftKey: 'draft', baseContentRevision: 3, autosaveRevision: 1,
    }));
    expect(result.current.autosaveState).toBe('saved');
  });

  it('debounces edits and saves the latest input, rather than a previous render', async () => {
    const props = { ...options(), isDirty: true };
    const { rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    const updated = { ...values, answers: { note: 'latest edit' } };
    rerender({ ...props, values: updated });
    await act(async () => { await vi.advanceTimersByTimeAsync(2999); });
    expect(saveReportAutosave).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(saveReportAutosave).toHaveBeenCalledExactlyOnceWith({
      organizationId: 'org', clientId: 'client', reportId: 'report', draftKey: 'draft',
      autosaveRevision: 1, payload: updated,
    });
  });

  it('holds a late draft against the synchronous lock even before submitting renders', async () => {
    const read = deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
    vi.mocked(loadReportAutosave).mockReturnValueOnce(read.promise);
    let locked = false;
    const props = { ...options(), isOperationRunning: () => locked };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(loadReportAutosave).toHaveBeenCalledOnce();
    locked = true;
    await act(async () => {
      read.resolve({ ok: true, data: { ...identity, payload: values, autosave_revision: 4 } });
    });
    locked = false;
    expect(result.current.hasHeldDraft()).toBe(true);
    expect(result.current.autosaveState).toBe('stopped');
    expect(props.restore).not.toHaveBeenCalled();
    act(() => result.current.discardCommittedAutosave());
    rerender({ ...props, isDirty: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).not.toHaveBeenCalled();
    expect(discardReportAutosave).not.toHaveBeenCalled();
    rerender({ ...props, draftKey: 'next', scopeKey: 'next' });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.hasHeldDraft()).toBe(false);
    expect(result.current.autosaveState).toBe('idle');
  });

  it('cancels queued autosave while a manual save or AI operation is pending', async () => {
    const props = { ...options(), isDirty: true };
    const { rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    rerender({ ...props, submitting: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(saveReportAutosave).not.toHaveBeenCalled();
    rerender(props);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).toHaveBeenCalledTimes(1);
  });

  it('never restores or autosaves approved records', async () => {
    renderHook(() => useRecordAutosave({ ...options(), status: 'approved', isDirty: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(loadReportAutosave).not.toHaveBeenCalled();
    expect(saveReportAutosave).not.toHaveBeenCalled();
  });

  it('discards old restoration after a scope switch', async () => {
    const old = deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
    vi.mocked(loadReportAutosave).mockReturnValueOnce(old.promise);
    const props = options();
    const { rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    rerender({ ...props, scopeKey: 'user:org2:client:report:draft2', organizationId: 'org2', draftKey: 'draft2' });
    await act(async () => { old.resolve({ ok: true, data: { payload: values, autosave_revision: 99 } }); });
    expect(loadReportAutosave).toHaveBeenLastCalledWith('org2', 'draft2');
    expect(props.restore).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('does not let a previous scope save advance the next draft revision', async () => {
    const old = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
    vi.mocked(saveReportAutosave).mockReturnValueOnce(old.promise);
    const props = { ...options(), isDirty: true };
    const { rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    rerender({ ...props, scopeKey: 'next-scope', draftKey: 'next-draft' });
    await act(async () => {
      old.resolve({ ok: true, data: { saved: true, stale: false, savedAt: null } });
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(saveReportAutosave).toHaveBeenLastCalledWith(expect.objectContaining({ draftKey: 'next-draft', autosaveRevision: 1 }));
  });

  it('keeps a failed autosave visible and permits saving the next edit', async () => {
    vi.mocked(saveReportAutosave).mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '保存できませんでした' } });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const props = { ...options(), isDirty: true };
      const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(result.current.autosaveState).toBe('error');
      rerender({ ...props, values: { ...values, answers: { note: 'retry edit' } } });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(result.current.autosaveState).toBe('saved');
      expect(saveReportAutosave).toHaveBeenLastCalledWith(expect.objectContaining({ autosaveRevision: 1 }));
      await act(async () => { result.current.discardCommittedAutosave(); });
      expect(discardReportAutosave).toHaveBeenCalledWith('org', 'draft');
      expect(result.current.autosaveState).toBe('idle');
    } finally {
      log.mockRestore();
    }
  });

  it('clears the queued save and ignores restoration on unmount', async () => {
    const pending = deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
    vi.mocked(loadReportAutosave).mockReturnValue(pending.promise);
    const props = { ...options(), isDirty: true };
    const { unmount } = renderHook(useRecordAutosave, { initialProps: props });
    unmount();
    await act(async () => {
      pending.resolve({ ok: true, data: { payload: values, autosave_revision: 1 } });
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(props.restore).not.toHaveBeenCalled();
    expect(saveReportAutosave).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('serializes in-flight edits and advances only from an acknowledged revision', async () => {
    const first = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
    vi.mocked(saveReportAutosave).mockReturnValueOnce(first.promise);
    const props = { ...options(), isDirty: true };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    rerender({ ...props, values: { ...values, answers: { note: 'second' } } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).toHaveBeenCalledTimes(1);
    await act(async () => { first.resolve({ ok: true, data: { saved: true, stale: false, savedAt: null } }); });
    expect(saveReportAutosave).toHaveBeenCalledTimes(2);
    expect(saveReportAutosave).toHaveBeenLastCalledWith(expect.objectContaining({
      autosaveRevision: 2, payload: { ...values, answers: { note: 'second' } },
    }));
    expect(result.current.autosaveState).toBe('saved');
    rerender({ ...props, values: { ...values, answers: { note: 'third' } } });
    expect(result.current.autosaveState).not.toBe('saved');
  });

  it.each([[false, true], [false, false], [true, true]])('stops on saved=%s stale=%s without guessing the next revision', async (saved, stale) => {
    vi.mocked(saveReportAutosave).mockResolvedValueOnce({ ok: true, data: { saved, stale, savedAt: null } });
    const props = { ...options(), isDirty: true };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(result.current.autosaveState).toBe('stopped');
    rerender({ ...props, values: { ...values, answers: { note: 'edit' } } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).toHaveBeenCalledTimes(1);
    expect(result.current.autosaveState).toBe('stopped');
  });

  it('does not overwrite typing or adopt an unseen revision during slow restoration', async () => {
    const old = deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
    vi.mocked(loadReportAutosave).mockReturnValueOnce(old.promise);
    const props = options();
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    rerender({ ...props, isDirty: true, values: { ...values, answers: { note: 'typed' } } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await act(async () => { old.resolve({ ok: true, data: { ...identity, payload: values, autosave_revision: 9 } }); });
    expect(props.restore).not.toHaveBeenCalled();
    expect(saveReportAutosave).not.toHaveBeenCalled();
    expect(result.current.autosaveState).toBe('stopped');
  });

  it.each([{ ...identity, client_id: 'other' }, { ...identity, report_id: null }, { ...identity, report_id: 'other' }, {}])(
    'protects a shared draft key on identity mismatch %j', async target => {
      const data = { ...target, payload: values, autosave_revision: 8 };
      vi.mocked(loadReportAutosave).mockResolvedValueOnce({ ok: true, data });
      const props = options();
      const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
      await act(async () => {});
      expect(props.restore).not.toHaveBeenCalled();
      expect(result.current.autosaveState).toBe('stopped');
      rerender({ ...props, isDirty: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      act(() => result.current.discardCommittedAutosave());
      expect(saveReportAutosave).not.toHaveBeenCalled();
      expect(discardReportAutosave).not.toHaveBeenCalled();
    },
  );

  it('does not guess a higher revision after a lost response', async () => {
    vi.mocked(saveReportAutosave).mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ ok: true, data: { saved: false, stale: true, savedAt: null } });
    const props = { ...options(), isDirty: true };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(result.current.autosaveState).toBe('error');
    rerender({ ...props, values: { ...values, answers: { note: 'new' } } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(vi.mocked(saveReportAutosave).mock.calls.map(([input]) => input.autosaveRevision)).toEqual([1, 1]);
    expect(result.current.autosaveState).toBe('stopped');
  });

  it('ignores an old conflict after the new scope is saved', async () => {
    const old = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
    vi.mocked(saveReportAutosave).mockReturnValueOnce(old.promise);
    const props = { ...options(), isDirty: true };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    rerender({ ...props, scopeKey: 'other', draftKey: 'other' });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await act(async () => { old.resolve({ ok: true, data: { saved: false, stale: true, savedAt: null } }); });
    expect(result.current.autosaveState).toBe('saved');
    expect(showToast).not.toHaveBeenCalled();
  });

  it('does not discard an unverified key or restore after a manual commit', async () => {
    const old = deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
    vi.mocked(loadReportAutosave).mockReturnValueOnce(old.promise);
    const props = options();
    const { result } = renderHook(useRecordAutosave, { initialProps: props });
    act(() => result.current.discardCommittedAutosave());
    await act(async () => { old.resolve({ ok: true, data: { ...identity, payload: values, autosave_revision: 9 } }); });
    expect(props.restore).not.toHaveBeenCalled();
    expect(discardReportAutosave).not.toHaveBeenCalled();
    expect(result.current.autosaveState).toBe('stopped');
  });

  it('drains an active write before discard and holds the next edit until deletion finishes', async () => {
    const write = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
    const deletion = deferred<Awaited<ReturnType<typeof discardReportAutosave>>>();
    vi.mocked(saveReportAutosave).mockReturnValueOnce(write.promise);
    vi.mocked(discardReportAutosave).mockReturnValueOnce(deletion.promise);
    const props = { ...options(), isDirty: true };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    rerender({ ...props, submitting: true });
    act(() => result.current.discardCommittedAutosave());
    rerender({ ...props, values: { ...values, answers: { note: 'after commit' } } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(discardReportAutosave).not.toHaveBeenCalled();
    expect(saveReportAutosave).toHaveBeenCalledTimes(1);
    await act(async () => { write.resolve({ ok: true, data: { saved: true, stale: false, savedAt: null } }); });
    expect(discardReportAutosave).toHaveBeenCalledExactlyOnceWith('org', 'draft');
    expect(saveReportAutosave).toHaveBeenCalledTimes(1);
    await act(async () => { deletion.resolve({ ok: true, data: { success: true } }); });
    expect(saveReportAutosave).toHaveBeenCalledTimes(2);
    expect(saveReportAutosave).toHaveBeenLastCalledWith(expect.objectContaining({
      autosaveRevision: 1, payload: { ...values, answers: { note: 'after commit' } },
    }));
    expect(result.current.autosaveState).toBe('saved');
  });

  it.each(['stale', 'reject', 'discard failure'])('does not overwrite an uncertain draft after %s', async failure => {
    const write = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
    vi.mocked(saveReportAutosave).mockReturnValueOnce(write.promise);
    if (failure === 'discard failure') vi.mocked(discardReportAutosave).mockRejectedValueOnce(new Error('timeout'));
    const props = { ...options(), isDirty: true };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    act(() => result.current.discardCommittedAutosave());
    await act(async () => {
      if (failure === 'reject') write.reject(new Error('timeout'));
      else write.resolve({ ok: true, data: { saved: failure !== 'stale', stale: failure === 'stale', savedAt: null } });
    });
    rerender({ ...props, values: { ...values, answers: { note: 'new' } } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(discardReportAutosave).toHaveBeenCalledTimes(failure === 'discard failure' ? 1 : 0);
    expect(saveReportAutosave).toHaveBeenCalledTimes(1);
    expect(result.current.autosaveState).toBe('stopped');
  });

  it.each(['switch', 'unmount'])('finishes cleanup for only the committed draft after %s', async change => {
    const write = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
    vi.mocked(saveReportAutosave).mockReturnValueOnce(write.promise);
    const props = { ...options(), isDirty: true };
    const { result, rerender, unmount } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    act(() => result.current.discardCommittedAutosave());
    if (change === 'switch') rerender({ ...props, scopeKey: 'new', draftKey: 'new' });
    else unmount();
    expect(discardReportAutosave).not.toHaveBeenCalled();
    await act(async () => { write.resolve({ ok: true, data: { saved: true, stale: false, savedAt: null } }); });
    expect(discardReportAutosave).toHaveBeenCalledExactlyOnceWith('org', 'draft');
    expect(showToast).not.toHaveBeenCalled();
  });

  it('does not discard twice for the same committed draft while cleanup is still pending', async () => {
    const deletion = deferred<Awaited<ReturnType<typeof discardReportAutosave>>>();
    vi.mocked(discardReportAutosave).mockReturnValueOnce(deletion.promise);
    const props = options();
    const { result } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    act(() => { result.current.discardCommittedAutosave(); result.current.discardCommittedAutosave(); });
    await act(async () => {});
    expect(discardReportAutosave).toHaveBeenCalledExactlyOnceWith('org', 'draft');
    await act(async () => { deletion.resolve({ ok: true, data: { success: true } }); });
    expect(discardReportAutosave).toHaveBeenCalledExactlyOnceWith('org', 'draft');
    act(() => result.current.discardCommittedAutosave());
    await act(async () => {});
    expect(discardReportAutosave).toHaveBeenCalledExactlyOnceWith('org', 'draft');
  });

  it('cleans a newly dispatched edit after another committed save in the same scope', async () => {
    const props = options();
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    act(() => result.current.discardCommittedAutosave());
    await act(async () => {});
    expect(discardReportAutosave).toHaveBeenCalledTimes(1);
    rerender({ ...props, isDirty: true, values: { ...props.values, answers: { note: '次の編集' } } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).toHaveBeenCalledOnce();
    act(() => result.current.discardCommittedAutosave());
    await act(async () => {});
    expect(discardReportAutosave).toHaveBeenCalledTimes(2);
  });

  it('waits for committed cleanup before restoring a new scope sharing the key', async () => {
    const deletion = deferred<Awaited<ReturnType<typeof discardReportAutosave>>>();
    vi.mocked(discardReportAutosave).mockReturnValueOnce(deletion.promise);
    const props = options();
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    act(() => result.current.discardCommittedAutosave());
    rerender({ ...props, scopeKey: 'new', reportId: 'new' });
    await act(async () => {});
    expect(loadReportAutosave).toHaveBeenCalledTimes(1);
    await act(async () => { deletion.resolve({ ok: true, data: { success: true } }); });
    expect(loadReportAutosave).toHaveBeenCalledTimes(2);
  });
  it('loads once on a ready StrictMode mount', async () => {
    const props = options();
    renderHook(useRecordAutosave, { initialProps: props, reactStrictMode: true });
    await act(async () => {});
    expect(loadReportAutosave).toHaveBeenCalledExactlyOnceWith('org', 'draft');
  });

  it.each(['other', null])('holds a changed report %s before its route catches up', async reportId => {
    const props = { ...options(), reportId: 'report' as string | null };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    const oldDiscard = result.current.discardCommittedAutosave;
    rerender({ ...props, reportId, isDirty: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    act(() => { oldDiscard(); result.current.discardCommittedAutosave(); });
    expect(result.current.autosaveState).toBe('stopped');
    expect(saveReportAutosave).not.toHaveBeenCalled();
    expect(discardReportAutosave).not.toHaveBeenCalled();
  });

  it('finishes deleting the new-record draft when its issued ID precedes the new URL', async () => {
    const props = { ...options(), reportId: null as string | null };
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    act(() => result.current.discardCommittedAutosave());
    rerender({ ...props, reportId: 'issued' });
    await act(async () => {});
    expect(discardReportAutosave).toHaveBeenCalledExactlyOnceWith('org', 'draft');
    expect(result.current.autosaveState).toBe('idle');
    expect(showToast).not.toHaveBeenCalled();
    rerender({ ...props, scopeKey: 'canonical', reportId: 'issued', isDirty: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      reportId: 'issued', autosaveRevision: 1,
    }));
  });
});

describe('draft identity across route changes', () => {
  it('does not restore a committed draft again after its cleanup failed', async () => {
    const props = options();
    vi.mocked(discardReportAutosave).mockRejectedValueOnce(new Error('synthetic'));
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    await act(async () => result.current.discardCommittedAutosave());
    expect(result.current.autosaveState).toBe('stopped');
    rerender({ ...props, scopeKey: 'other', draftKey: 'other' });
    await act(async () => {});
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({ ok: true, data: { ...identity, payload: values, autosave_revision: 7 } });
    rerender(props);
    await act(async () => {});
    expect(result.current.autosaveState).toBe('stopped');
    expect(loadReportAutosave).toHaveBeenCalledTimes(2);
    expect(props.restore).not.toHaveBeenCalled();
  });

  it.each(['shift:part1', 'shift:part2', 'shift:whole', 'shift:segment:a'])('requires the matching unsaved shift portion %s on read and write', async shiftTarget => {
    const props = { ...options(), reportId: null, shiftTarget };
    const payload = { ...values, shiftTarget };
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({
      ok: true, data: { client_id: 'client', report_id: null, autosave_revision: 3, payload },
    });
    const { rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    expect(props.restore).toHaveBeenCalledWith(payload);
    rerender({ ...props, isDirty: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).not.toHaveBeenCalled();
    const updated = { ...values, serviceTime: '0.5' };
    rerender({ ...props, isDirty: true, values: updated });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      reportId: null, autosaveRevision: 4, payload: { ...updated, shiftTarget },
    }));
  });

  it.each([
    ['shift:part2', 'shift:part1'], ['other:part1', 'shift:part1'], [undefined, 'shift:part2'], ['shift:part2', undefined],
    ['shift:segment:a', 'shift:segment:b'], ['shift:segment:a', 'other:segment:a'], ['shift:segment:a', 'shift:whole'],
    [undefined, 'shift:segment:a'], ['shift:segment:b', undefined], ['shift:whole', 'other:whole'],
  ])('keeps the original draft when %s does not match %s', async (saved, target) => {
    const props = { ...options(), reportId: null, shiftTarget: target };
    const payload = saved === undefined ? values : { ...values, shiftTarget: saved };
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({
      ok: true, data: { client_id: 'client', report_id: null, autosave_revision: 3, payload },
    });
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    rerender({ ...props, isDirty: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    act(() => result.current.discardCommittedAutosave());
    expect(result.current.autosaveState).toBe('stopped');
    expect(props.restore).not.toHaveBeenCalled();
    expect(saveReportAutosave).not.toHaveBeenCalled();
    expect(discardReportAutosave).not.toHaveBeenCalled();
  });

  it('rejects a different portion while the previous read is in flight on the same draft key', async () => {
    const props = { ...options(), reportId: null, shiftTarget: 'shift:part1' };
    const old = deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
    vi.mocked(loadReportAutosave).mockReturnValueOnce(old.promise);
    const { result, rerender } = renderHook(useRecordAutosave, { initialProps: props });
    await act(async () => {});
    rerender({ ...props, shiftTarget: 'shift:part2', isDirty: true });
    await act(async () => {
      old.resolve({ ok: true, data: { client_id: 'client', report_id: null, autosave_revision: 1,
        payload: { ...values, shiftTarget: 'shift:part1' } } });
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(result.current.autosaveState).toBe('stopped');
    expect(props.restore).not.toHaveBeenCalled();
    expect(saveReportAutosave).not.toHaveBeenCalled();
  });

  it('waits for the dispatched write when returning to the same segment before its save completes', async () => {
    const previous = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
    vi.mocked(saveReportAutosave).mockReturnValueOnce(previous.promise);
    const a = { ...options(), reportId: null, shiftTarget: 'shift:segment:a' };
    const { rerender, result } = renderHook(useRecordAutosave, { initialProps: { ...a, isDirty: true } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(saveReportAutosave).toHaveBeenCalledOnce();
    rerender({ ...a, scopeKey: 'b', draftKey: 'b', shiftTarget: 'shift:segment:b' });
    await act(async () => {});
    expect(loadReportAutosave).toHaveBeenCalledTimes(2);
    rerender(a);
    await act(async () => {});
    expect(loadReportAutosave).toHaveBeenCalledTimes(2);
    const payload = { ...values, shiftTarget: a.shiftTarget };
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({
      ok: true, data: { client_id: 'client', report_id: null, autosave_revision: 1, payload },
    });
    await act(async () => { previous.resolve({ ok: true, data: { saved: true, stale: false, savedAt: null } }); });
    expect(loadReportAutosave).toHaveBeenCalledTimes(3);
    expect(a.restore).toHaveBeenCalledExactlyOnceWith(payload);
    expect(result.current.autosaveState).toBe('saved');
  });

  it('never labels another segment or a later edit as saved, including during render', async () => {
    const a = { ...options(), reportId: null, shiftTarget: 'shift:segment:a', isDirty: true };
    const states: string[] = [];
    const { result, rerender } = renderHook((props: typeof a) => {
      const state = useRecordAutosave(props);
      states.push(state.autosaveState);
      return state;
    }, { initialProps: a });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(result.current.autosaveState).toBe('saved');
    states.length = 0;
    rerender({ ...a, values: { ...values, answers: { note: 'changed' } } });
    expect(states).not.toContain('saved');
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(result.current.autosaveState).toBe('saved');
    states.length = 0;
    rerender({ ...a, scopeKey: 'b', draftKey: 'b', shiftTarget: 'shift:segment:b', isDirty: false });
    expect(states).not.toContain('saved');
  });
});
