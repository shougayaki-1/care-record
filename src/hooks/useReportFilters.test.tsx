// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReportFilters } from './useReportFilters';

const navigation = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace, push: navigation.push }),
  useSearchParams: () => navigation.params,
}));

const options = { userId: 'user-a', organizationId: 'org-a', clients: [{ id: 'client-a' }] };
const key = 'care-record-report-filters:v1:user-a:org-a:list';

describe('useReportFilters', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
  beforeEach(() => {
    window.localStorage.clear();
    navigation.params = new URLSearchParams();
    navigation.replace.mockClear();
  });

  it('exposes a single transient return token only while resolving its exact URL, then strips it from preferences and canonical URL', () => {
    vi.useFakeTimers();
    navigation.params = new URLSearchParams('clientId=client-a&from=2026-01-01&to=2026-02-01&reportReturn=opaque');
    const { result, rerender } = renderHook(() => useReportFilters(options));
    expect(result.current.ready).toBe(true);
    expect(result.current.reportReturnToken).toBe('opaque');
    expect(result.current.filterClientId).toBe('client-a');
    act(() => vi.runOnlyPendingTimers());
    expect(localStorage.getItem(key)).not.toContain('opaque');
    const replacement = navigation.replace.mock.calls.at(-1)![0] as string;
    expect(replacement).not.toContain('reportReturn');
    navigation.params = new URL(replacement, 'https://example.test').searchParams;
    rerender();
    expect(result.current.reportReturnToken).toBeNull();
    navigation.params = new URLSearchParams('reportReturn=a&reportReturn=b');
    rerender();
    expect(result.current.reportReturnToken).toBeNull();
  });

  it('shows all dates by default for the unapproved and pending views', () => {
    navigation.params = new URLSearchParams('status=unapproved');
    const unapproved = renderHook(() => useReportFilters(options));
    expect(unapproved.result.current.startDate).toBe('');
    expect(unapproved.result.current.endDate).toBe('');
    expect(unapproved.result.current.onlyPending).toBe(true);
    unapproved.unmount();

    navigation.params = new URLSearchParams('recordStatus=pending');
    const pending = renderHook(() => useReportFilters(options));
    expect(pending.result.current.startDate).toBe('');
    expect(pending.result.current.endDate).toBe('');
    pending.unmount();
  });

  it('keeps explicitly requested dates in the unapproved view', () => {
    navigation.params = new URLSearchParams('status=unapproved&from=2026-01-01&to=2026-02-01');
    const { result } = renderHook(() => useReportFilters(options));
    expect(result.current.startDate).toBe('2026-01-01');
    expect(result.current.endDate).toBe('2026-02-01');
  });

  it('clears the ordinary default month when switching to pending', () => {
    const { result } = renderHook(() => useReportFilters(options));
    expect(result.current.startDate).toMatch(/^\d{4}-\d{2}-01$/);
    act(() => result.current.setOnlyPending(true));
    expect(result.current.startDate).toBe('');
  });

  it('keeps an explicit current-month shortcut even for pending records', () => {
    navigation.params = new URLSearchParams('status=unapproved&period=current_month');
    const { result } = renderHook(() => useReportFilters(options));
    expect(result.current.startDate).toMatch(/^\d{4}-\d{2}-01$/);
    expect(result.current.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});


describe('saved report filters', () => {
  beforeEach(() => {
    localStorage.clear();
    navigation.params = new URLSearchParams();
    navigation.replace.mockClear();
    vi.useFakeTimers();
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

  function saveFilters() {
    const hook = renderHook(() => useReportFilters(options));
    act(() => {
      hook.result.current.setFilterClientId('client-a');
      hook.result.current.setStartDate('');
      hook.result.current.setEndDate('2026-10-20');
      hook.result.current.setFilterStatus('approved');
      hook.result.current.setOrder('asc');
      hook.result.current.setOrderBy('client_name');
    });
    hook.unmount();
  }

  it('restores client, empty dates, status and sort on a fresh mount without a URL', () => {
    saveFilters();
    const { result } = renderHook(() => useReportFilters(options));
    expect(result.current).toMatchObject({ ready: true, filterClientId: 'client-a', startDate: '', endDate: '2026-10-20', filterStatus: 'approved', order: 'asc', orderBy: 'client_name' });
    expect(Object.keys(JSON.parse(localStorage.getItem(key)!)).sort()).toEqual(['version', 'filterClientId', 'filterStatus', 'startDate', 'endDate', 'onlyPending', 'order', 'orderBy', 'isCurrentMonth'].sort());
  });


  it('does not overwrite stored conditions during StrictMode initialization', () => {
    saveFilters();
    const { result } = renderHook(() => useReportFilters(options), { wrapper: StrictMode });
    act(() => vi.runOnlyPendingTimers());
    expect(result.current.filterClientId).toBe('client-a');
    expect(JSON.parse(localStorage.getItem(key)!).filterClientId).toBe('client-a');
    expect(navigation.replace).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid dates and old versions in otherwise complete saved data', () => {
    saveFilters();
    const saved = JSON.parse(localStorage.getItem(key)!);
    for (const patch of [{ startDate: '2026-02-30' }, { version: 0 }]) {
      localStorage.setItem(key, JSON.stringify({ ...saved, ...patch }));
      const hook = renderHook(() => useReportFilters(options));
      expect(hook.result.current.filterClientId).toBe('all');
      hook.unmount();
    }
  });

  it('keeps explicit dates when turning on pending-only and restores the switch', () => {
    const hook = renderHook(() => useReportFilters(options));
    act(() => {
      hook.result.current.setStartDate('2026-01-01');
      hook.result.current.setEndDate('2026-10-20');
    });
    act(() => hook.result.current.setOnlyPending(true));
    expect(hook.result.current.startDate).toBe('2026-01-01');
    hook.unmount();
    const restored = renderHook(() => useReportFilters(options));
    expect(restored.result.current).toMatchObject({ onlyPending: true, startDate: '2026-01-01', endDate: '2026-10-20' });
  });

  it('restores legacy pending-only preferences even when an individual status was also saved', () => {
    saveFilters();
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), onlyPending: true }));
    const hook = renderHook(() => useReportFilters(options));
    expect(hook.result.current).toMatchObject({ filterStatus: 'all', onlyPending: true });
    hook.unmount();
    navigation.params = new URLSearchParams('recordStatus=approved&status=unapproved');
    expect(renderHook(() => useReportFilters(options)).result.current).toMatchObject({ filterStatus: 'all', onlyPending: true });
  });

  it('continues updating the URL if storage writes exceed quota', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    const hook = renderHook(() => useReportFilters(options));
    act(() => hook.result.current.setEndDate('2026-10-20'));
    act(() => vi.runOnlyPendingTimers());
    expect(navigation.replace.mock.calls.at(-1)![0]).toContain('to=2026-10-20');
  });

  it('prioritizes explicit URL values including empty dates and false switches', () => {
    saveFilters();
    navigation.params = new URLSearchParams('clientId=all&recordStatus=pending&from=&to=&status=all&order=desc&orderBy=start_at');
    const { result } = renderHook(() => useReportFilters(options));
    expect(result.current).toMatchObject({ filterClientId: 'all', filterStatus: 'pending', startDate: '', endDate: '', onlyPending: false, order: 'desc', orderBy: 'start_at' });
  });

  it('pending and current-month shortcuts override conflicting saved modes', () => {
    saveFilters();
    navigation.params = new URLSearchParams('status=unapproved');
    const hook = renderHook(() => useReportFilters(options));
    expect(hook.result.current).toMatchObject({ filterStatus: 'all', onlyPending: true });
    navigation.params = new URLSearchParams('period=current_month');
    hook.rerender();
    expect(hook.result.current.onlyPending).toBe(false);
    expect(hook.result.current.startDate).toMatch(/^\d{4}-\d{2}-01$/);
    expect(hook.result.current.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('recomputes the current month in Japan and lets edited dates leave the shortcut', () => {
    vi.setSystemTime(new Date('2026-10-31T15:30:00Z'));
    navigation.params = new URLSearchParams('period=current_month');
    const hook = renderHook(() => useReportFilters(options));
    expect(hook.result.current).toMatchObject({ startDate: '2026-11-01', endDate: '2026-11-30' });
    hook.unmount();
    vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
    navigation.params = new URLSearchParams();
    const restored = renderHook(() => useReportFilters(options));
    expect(restored.result.current).toMatchObject({ startDate: '2026-12-01', endDate: '2026-12-31' });
    act(() => restored.result.current.setStartDate('2026-12-02'));
    expect(restored.result.current.isCurrentMonth).toBe(false);
  });

  it('keeps the exact explicitly transferred search in both modes, including unapproved and shift context', () => {
    navigation.params = new URLSearchParams('clientId=client-a&status=unapproved&from=&to=2026-10-20&order=asc&orderBy=client_name&shiftId=shift-a');
    const hook=renderHook(() => useReportFilters(options));
    const expected={filterClientId:'client-a',filterStatus:'all',onlyPending:true,startDate:'',endDate:'2026-10-20',order:'asc',orderBy:'client_name',filterShiftId:'shift-a'};
    expect(hook.result.current).toMatchObject(expected);
    navigation.push.mockClear();
    const priorReplaces=navigation.replace.mock.calls.length;
    act(() => hook.result.current.switchMode(true));
    // The outstanding canonical replace must not race this explicit push.
    act(() => vi.runOnlyPendingTimers());
    expect(navigation.replace.mock.calls.length).toBe(priorReplaces);
    navigation.params=new URL(navigation.push.mock.lastCall![0],'https://example.test').searchParams;
    hook.rerender();
    expect(hook.result.current).toMatchObject({...expected,isExportView:true,ready:true});
    act(() => hook.result.current.switchMode(false));
    navigation.params=new URL(navigation.push.mock.lastCall![0],'https://example.test').searchParams;
    hook.rerender();
    expect(hook.result.current).toMatchObject({...expected,isExportView:false,ready:true});
  });

  it('keeps export preferences independent and never inherits the pending switch', () => {
    saveFilters();
    navigation.params = new URLSearchParams('view=export');
    const hook = renderHook(() => useReportFilters(options));
    expect(hook.result.current).toMatchObject({ filterClientId: 'all', filterStatus: 'approved', onlyPending: false });
    act(() => hook.result.current.setEndDate('2026-09-30'));
    hook.unmount();
    navigation.params = new URLSearchParams();
    const list = renderHook(() => useReportFilters(options));
    expect(list.result.current.endDate).toBe('2026-10-20');
  });

  it('isolates account/organization changes, ignoring the previous scope URL', () => {
    saveFilters();
    const hook = renderHook((props) => useReportFilters(props), { initialProps: options });
    act(() => vi.runOnlyPendingTimers());
    const url = navigation.replace.mock.calls.at(-1)![0] as string;
    navigation.params = new URLSearchParams(url.split('?')[1]);
    hook.rerender(options);
    hook.rerender({ ...options, organizationId: 'org-b' });
    expect(hook.result.current).toMatchObject({ filterClientId: 'all', endDate: '', order: 'desc' });
    hook.rerender({ ...options, userId: 'user-b' });
    expect(hook.result.current.filterClientId).toBe('all');
    hook.rerender(options);
    expect(hook.result.current).toMatchObject({ filterClientId: 'client-a', endDate: '2026-10-20' });
  });

  it('waits for scope and client validation before writing or searching', () => {
    saveFilters();
    const saved = localStorage.getItem(key);
    const hook = renderHook((props: Parameters<typeof useReportFilters>[0]) => useReportFilters(props), { initialProps: { userId: null } as Parameters<typeof useReportFilters>[0] });
    expect(hook.result.current.ready).toBe(false);
    hook.rerender({ userId: options.userId, organizationId: options.organizationId });
    expect(hook.result.current.ready).toBe(false);
    expect(localStorage.getItem(key)).toBe(saved);
    hook.rerender(options);
    expect(hook.result.current.filterClientId).toBe('client-a');
  });

  it('resolves an explicit all-client search while the roster is pending, without rerouting on arrival', () => {
    saveFilters();
    navigation.params = new URLSearchParams('clientId=all&recordStatus=approved&from=&to=');
    const { clients, ...withoutRoster } = options;
    const hook = renderHook((props: Parameters<typeof useReportFilters>[0]) => useReportFilters(props), { initialProps: withoutRoster as Parameters<typeof useReportFilters>[0] });
    expect(hook.result.current).toMatchObject({ ready: true, filterClientId: 'all', filterStatus: 'approved', startDate: '' });
    const previousUrl = navigation.replace.mock.calls.length;
    hook.rerender({ ...withoutRoster, clients });
    expect(hook.result.current).toMatchObject({ ready: true, filterClientId: 'all', filterStatus: 'approved', startDate: '' });
    expect(navigation.replace.mock.calls.length).toBe(previousUrl);
  });

  it('does not run a client-specific deep link with all-client filters while the roster is pending', () => {
    const { clients, ...withoutRoster } = options;
    const hook = renderHook((props: Parameters<typeof useReportFilters>[0]) => useReportFilters(props), { initialProps: withoutRoster as Parameters<typeof useReportFilters>[0] });
    expect(hook.result.current).toMatchObject({ ready: true, filterClientId: 'all' });
    navigation.params = new URLSearchParams('clientId=client-a');
    hook.rerender(withoutRoster);
    expect(hook.result.current.ready).toBe(false);
    hook.rerender({ ...withoutRoster, clients });
    expect(hook.result.current).toMatchObject({ ready: true, filterClientId: 'client-a' });
  });

  it.each(['{broken', '{"version":0}', '{"version":1,"startDate":"2026-99-99"}'])('falls back from invalid preferences: %s', (saved) => {
    localStorage.setItem(key, saved);
    const { result } = renderHook(() => useReportFilters(options));
    expect(result.current).toMatchObject({ ready: true, filterClientId: 'all', filterStatus: 'all', order: 'desc' });
  });

  it('never broadens a restored export when its previous client is missing, but lets the user choose a new target',()=>{
    navigation.params=new URLSearchParams('view=export&exportScope=restored&shiftId=shift-a&clientId=deleted-client&from=&to=2026-12-20');
    const hook=renderHook(()=>useReportFilters(options));
    expect(hook.result.current).toMatchObject({ready:true,filterClientId:'deleted-client',filterShiftId:'shift-a',protectedExportScope:true});
    act(()=>vi.runOnlyPendingTimers());
    const restoredQuery=new URL(navigation.replace.mock.lastCall![0],'https://example.test').searchParams;
    expect(restoredQuery.get('exportScope')).toBe('restored');
    expect(localStorage.getItem('care-record-report-filters:v1:user-a:org-a:export')).not.toContain('protectedExportScope');
    for (const exportView of [false,true]) {
      act(()=>hook.result.current.switchMode(exportView));
      navigation.params=new URL(navigation.push.mock.lastCall![0],'https://example.test').searchParams;
      expect(navigation.params.get('exportScope')).toBe('restored');
      hook.rerender();
      expect(hook.result.current).toMatchObject({ready:true,isExportView:exportView,filterClientId:'deleted-client',filterShiftId:'shift-a',protectedExportScope:true});
    }
    act(()=>hook.result.current.setFilterClientId('all'));
    expect(hook.result.current).toMatchObject({filterClientId:'all',filterShiftId:'shift-a',protectedExportScope:false});
  });

  it('drops a missing client and never persists a temporary shift filter', () => {
    saveFilters();
    navigation.params = new URLSearchParams('shiftId=shift-a&clientId=deleted-client');
    const hook = renderHook(() => useReportFilters(options));
    expect(hook.result.current).toMatchObject({ filterClientId: 'all', filterShiftId: 'shift-a' });
    hook.unmount();
    navigation.params = new URLSearchParams();
    const restored = renderHook(() => useReportFilters(options));
    expect(restored.result.current.filterShiftId).toBeNull();
  });

  it('works when localStorage reads/writes throw and resets persistent filters', () => {
    saveFilters();
    const hook = renderHook(() => useReportFilters(options));
    act(() => hook.result.current.resetFilters());
    expect(hook.result.current).toMatchObject({ filterClientId: 'all', filterShiftId: null, filterStatus: 'all', onlyPending: false, endDate: '', order: 'desc' });
    hook.unmount();
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
    const blocked = renderHook(() => useReportFilters(options));
    act(() => blocked.result.current.setStartDate('2026-01-01'));
    expect(blocked.result.current.startDate).toBe('2026-01-01');
  });

  it('acknowledges its own URL without losing edits and follows Back/Forward URL values', () => {
    const hook = renderHook(() => useReportFilters(options));
    act(() => hook.result.current.setStartDate('2026-01-01'));
    act(() => vi.runOnlyPendingTimers());
    const url = navigation.replace.mock.calls.at(-1)![0] as string;
    navigation.replace.mockClear();
    navigation.params = new URLSearchParams(url.split('?')[1]);
    hook.rerender();
    act(() => vi.runOnlyPendingTimers());
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(hook.result.current.startDate).toBe('2026-01-01');
    for (const from of ['2026-02-01', '2026-01-01']) {
      navigation.params = new URLSearchParams(`from=${from}&to=&status=all`);
      hook.rerender();
      expect(hook.result.current.startDate).toBe(from);
    }
  });
});
