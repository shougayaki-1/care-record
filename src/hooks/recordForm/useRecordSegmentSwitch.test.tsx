// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAsyncRecordAction } from '@/hooks/useAsyncRecordAction';
import { useRecordSegmentSwitch } from './useRecordSegmentSwitch';

vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
afterEach(cleanup);

function options() {
  return {
    userId: 'user', organizationId: 'office', clientId: 'client', shiftId: 'shift',
    startSwitch: (navigate: () => void) => navigate(),
    segmentId: 'a' as string | null, draftKey: 'original', currentReportId: null as string | null,
    shiftSegments: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    isDirty: false, loading: false, submitting: false, formState: { answers: { note: '入力中' } },
    externalPending: { current: false }, router: { replace: vi.fn(), push: vi.fn() }, preserveDraft: vi.fn().mockResolvedValue(true),
  };
}

function setup(props = options()) {
  const hook = renderHook((current: ReturnType<typeof options>) => {
    const { run, pending, error } = useAsyncRecordAction(current.draftKey);
    const change = useRecordSegmentSwitch({ ...current, submitting: current.submitting || pending, run });
    return { ...change, error };
  }, { initialProps: props, reactStrictMode: true });
  const move = async (id: string) => {
    await act(async () => { await hook.result.current.handleSegmentChange(id); });
    expect(props.router.push).not.toHaveBeenCalled();
    const url = new URL(props.router.replace.mock.calls.at(-1)![0], 'https://synthetic.invalid');
    expect(url.pathname).toBe('/app/record/client');
    expect(url.searchParams.get('segmentId')).toBe(id);
    expect(url.searchParams.get('shiftId')).toBe(props.shiftId);
    return url.searchParams.get('draftKey')!;
  };
  return { ...hook, move };
}

it('selects once without confirmation and never reuses the unassigned key', async () => {
  const props = { ...options(), segmentId: null };
  const { move } = setup(props);
  const key = await move('b');
  expect(key).toBeTruthy();
  expect(key).not.toBe(props.draftKey);
  expect(props.router.replace).toHaveBeenCalledOnce();
  expect(props.preserveDraft).not.toHaveBeenCalled();
});

it('ignores the current or unrelated segment, loading, submission and existing reports', async () => {
  const props = { ...options(), isDirty: true };
  const { result, rerender } = setup(props);
  await act(async () => {
    await result.current.handleSegmentChange('a');
    await result.current.handleSegmentChange('unrelated');
  });
  for (const change of [{ loading: true }, { submitting: true }, { currentReportId: 'saved' }, { externalPending: { current: true } }]) {
    rerender({ ...props, ...change });
    await act(async () => { await result.current.handleSegmentChange('b'); });
  }
  expect(props.router.push).not.toHaveBeenCalled();
  expect(props.router.replace).not.toHaveBeenCalled();
  expect(props.preserveDraft).not.toHaveBeenCalled();
});

it('starts the dirty save synchronously under the action lock and switches only once after acknowledgement', async () => {
  const props = { ...options(), isDirty: true };
  let respond!: (ok: boolean) => void;
  props.preserveDraft.mockReturnValueOnce(new Promise<boolean>(resolve => { respond = resolve; }));
  const { result } = setup(props);
  await act(async () => {
    const first = result.current.handleSegmentChange('b');
    expect(props.preserveDraft).toHaveBeenCalledOnce();
    await result.current.handleSegmentChange('c');
    expect(props.router.push).not.toHaveBeenCalled();
    expect(props.router.replace).not.toHaveBeenCalled();
    respond(true);
    await first;
  });
  expect(props.preserveDraft).toHaveBeenCalledOnce();
  expect(props.router.replace).not.toHaveBeenCalled();
  expect(props.router.push).toHaveBeenCalledOnce();
  const url = new URL(props.router.push.mock.calls[0][0], 'https://synthetic.invalid');
  expect(Object.fromEntries(url.searchParams)).toEqual({ shiftId: 'shift', segmentId: 'b', draftKey: expect.any(String) });
  expect(url.searchParams.get('draftKey')).not.toBe(props.draftKey);
});

it.each(['false', 'rejected'])('keeps the input and a visible error without retry on %s', async failure => {
  const props = { ...options(), isDirty: true };
  if (failure === 'false') props.preserveDraft.mockResolvedValueOnce(false);
  else props.preserveDraft.mockRejectedValueOnce(new Error('private transport failure'));
  const { result } = setup(props);
  await act(async () => { await result.current.handleSegmentChange('b'); });
  expect(props.preserveDraft).toHaveBeenCalledOnce();
  expect(props.router.push).not.toHaveBeenCalled();
  expect(props.router.replace).not.toHaveBeenCalled();
  expect(result.current.error).toContain('入力はこの画面に残っています');
  expect(result.current.error).toContain('「下書き」で保存');
  expect(result.current.error).not.toContain('private');
  expect(props.formState.answers.note).toBe('入力中');
});

it('uses distinct keys and recovers the original across three segments', async () => {
  const props = options();
  const { move, rerender } = setup(props);
  const b = await move('b');
  rerender({ ...props, segmentId: 'b', draftKey: b, loading: true });
  rerender({ ...props, segmentId: 'b', draftKey: b });
  const c = await move('c');
  expect(new Set([b, c, props.draftKey]).size).toBe(3);
  rerender({ ...props, segmentId: 'c', draftKey: c });
  expect(await move('a')).toBe(props.draftKey);
  expect(props.preserveDraft).not.toHaveBeenCalled();
});

it.each(['userId', 'organizationId', 'clientId', 'shiftId', 'draftKey', 'segmentId'])(
  'does not recover a key after a change to %s', async field => {
    const props = options();
    const { move, rerender, result } = setup(props);
    const b = await move('b');
    rerender({ ...props, segmentId: 'b', draftKey: b, [field]: field === 'segmentId' ? 'c' : 'other' });
    await act(async () => { await result.current.handleSegmentChange('a'); });
    expect(props.router.replace).toHaveBeenCalledTimes(2);
    const query = new URL(props.router.replace.mock.calls[1][0], 'https://synthetic.invalid').searchParams;
    expect(query.get('draftKey')).not.toBe(props.draftKey);
  },
);

it.each([{ userId: 'other' }, { formState: { answers: { note: '変更後' } } }, { loading: true }])(
  'invalidates the pending switch after a change %j', async change => {
    const props = { ...options(), isDirty: true };
    let respond!: (ok: boolean) => void;
    props.preserveDraft.mockReturnValueOnce(new Promise<boolean>(resolve => { respond = resolve; }));
    const { result, rerender } = setup(props);
    let first!: Promise<void>;
    act(() => { first = result.current.handleSegmentChange('b'); });
    rerender({ ...props, ...change });
    await act(async () => { respond(true); await first; });
    expect(props.router.push).not.toHaveBeenCalled();
    expect(props.router.replace).not.toHaveBeenCalled();
  },
);

it.each(['original', 'replaced', 'unrelated'])('checks the immediate %s history entry before returning to A', async kind => {
  const props = { ...options(), isDirty: true };
  const source = { id: 'a', key: 'key-a', index: 0, sameDocument: true,
    url: location.origin + '/app/record/client?shiftId=shift&segmentId=a&draftKey=original' };
  const traverseTo = vi.fn(() => ({ finished: Promise.resolve() }));
  const navigation = { currentEntry: source, entries: () => [source], traverseTo };
  vi.stubGlobal('navigation', navigation);
  try {
    const { result, rerender } = setup(props);
    await act(async () => result.current.handleSegmentChange('b'));
    const url = new URL(props.router.push.mock.calls[0][0], location.origin);
    navigation.currentEntry = { ...source, id: 'b', key: 'key-b', index: 1, url: url.href };
    if (kind === 'replaced') navigation.entries = () => [{ ...source, id: 'other' }];
    if (kind === 'unrelated') navigation.entries = () => [{ ...source, url: 'https://other.invalid/' }];
    rerender({ ...props, segmentId: 'b', draftKey: url.searchParams.get('draftKey')!, isDirty: false });
    await act(async () => result.current.handleSegmentChange('a'));
    if (kind === 'original') {
      expect(traverseTo).toHaveBeenCalledExactlyOnceWith('key-a');
      expect(props.router.replace).not.toHaveBeenCalled();
    } else {
      expect(traverseTo).not.toHaveBeenCalled();
      expect(props.router.replace).toHaveBeenCalledExactlyOnceWith(new URL(source.url).pathname + new URL(source.url).search);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it('carries the validated management month across a new segment', async () => {
  const props = { ...options(), shiftQuery: 'shiftTab=byStaff&month=2027-03' };
  const { move } = setup(props);
  await move('b');
  expect(props.router.replace.mock.calls[0][0]).toMatch(/&shiftTab=byStaff&month=2027-03$/);
});
