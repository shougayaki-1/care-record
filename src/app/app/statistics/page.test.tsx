// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { getStatisticsData } from '@/app/actions/statistics';

const mocks = vi.hoisted(() => ({
    getStatisticsData: vi.fn<typeof getStatisticsData>(),
    org: 'org-a', holdDeferred: false,
    lastDeferred: undefined as unknown,
    attendance: false, allStaffAttendance: false,
}));

const aggregateCalls = vi.hoisted(() => vi.fn());
vi.mock('@/utils/overtimeReferenceDisplay', async importOriginal => {
    const actual = await importOriginal<typeof import('@/utils/overtimeReferenceDisplay')>();
    return {
        ...actual,
        aggregateStatisticsForDisplay: (...args: Parameters<typeof actual.aggregateStatisticsForDisplay>) => {
            aggregateCalls(...args);
            return actual.aggregateStatisticsForDisplay(...args);
        },
    };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock('@/context/WorkspaceContext', () => ({
    useWorkspace: () => ({ currentOrg: { id: mocks.org }, loading: false }),
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/features/attendance/AttendanceNavigation', () => ({ useAttendanceMenu: () => ({ paths: new Set(mocks.attendance ? ['/app/attendance-v2/work'] : []), allStaffAttendance: mocks.allStaffAttendance }) }));
vi.mock('@/app/actions/statistics', () => ({ getStatisticsData: mocks.getStatisticsData }));
vi.mock('react', async importOriginal => {
    const react = await importOriginal<typeof import('react')>();
    return {
        ...react,
        // Make an otherwise scheduler-dependent deferred frame observable.
        useDeferredValue: <T,>(value: T): T => {
            const deferred = react.useDeferredValue(value);
            react.useLayoutEffect(() => {
                if (!mocks.holdDeferred) mocks.lastDeferred = deferred;
            }, [deferred]);
            return mocks.holdDeferred && mocks.lastDeferred !== undefined ? mocks.lastDeferred as T : deferred;
        },
    };
});

import StatisticsPage from './page';

type StatisticsReply = Awaited<ReturnType<typeof getStatisticsData>>;

function fixture(staffName: string, clientName: string, month = '2026-12', preview = false): StatisticsReply {
    return {
        ok: true,
        data: {
            shiftsWithLinks: [{
                id: 'shift', start_at: `${month}-04T03:00:00Z`, end_at: `${month}-04T05:00:00Z`,
                status: 'published', client_id: 'client', clients: { name: clientName },
                shift_staffs: [{ staff_id: 'staff', staffs: { name: staffName } }],
                shift_segments: [], report_shifts: [],
            }],
            reports: [], premiumTypes: [], internalWorkRecords: [],
            ...(preview && { staffIdentityPreviewEnabled: true as const }),
        },
    };
}

function deferredReply() {
    let resolve!: (result: StatisticsReply) => void;
    const promise = new Promise<StatisticsReply>(done => { resolve = done; });
    return { promise, resolve };
}

const exportButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'CSVダウンロード' });
const csvHeader = '氏名,予定時間(h),実績時間(h),サービス(h),移動(h),内勤(h),差異(h),承認待ち件数,差戻し件数';
const expectedCsv = (name: string) => `\uFEFF${csvHeader}\n"${name}",2.00,0.00,0.00,0.00,0.00,-2.00,0,0`;
const bytes = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
        const bytes = new Uint8Array(reader.result as ArrayBuffer);
        resolve(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes));
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(blob);
});

let files: Array<{ name: string; blob: Blob }>;
let objectUrls: Map<string, Blob>;
let afterDownload: Array<() => void>;

function clickExport() {
    // Capture only the cleanup scheduled during this user action, without faking
    // the unrelated timers used by React and Testing Library while loading.
    const timer = vi.spyOn(window, 'setTimeout');
    try {
        fireEvent.click(exportButton());
        timer.mock.calls.forEach(([handler, delay], index) => {
            if (typeof handler === 'function' && delay === 1000) {
                window.clearTimeout(timer.mock.results[index].value);
                afterDownload.push(() => handler());
            }
        });
    } finally {
        timer.mockRestore();
    }
}
beforeEach(() => {
    mocks.org = 'org-a'; mocks.attendance = false; mocks.allStaffAttendance = false; files = [];
    mocks.holdDeferred = false;
    mocks.lastDeferred = undefined;
    mocks.getStatisticsData.mockReset();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 18, 12));
    objectUrls = new Map<string, Blob>();
    afterDownload = [];
    let nextObjectId = 0;
    const createObjectURL = (blob: Blob) => {
        const url = `blob:statistics-test-${++nextObjectId}`;
        objectUrls.set(url, blob);
        return url;
    };
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
        createObjectURL,
        revokeObjectURL: (url: string) => { objectUrls.delete(url); },
    }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
        files.push({ name: this.download, blob: objectUrls.get(this.href)! });
    });
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('statistics CSV UI snapshot', () => {
    it('filters visible rows only and keeps the selected month and CSV snapshot independent of search', async () => {
        mocks.getStatisticsData.mockResolvedValue(fixture('職員A', '利用者A'));
        render(<StatisticsPage />);
        const search = await screen.findByRole('searchbox', { name: '職員を検索' });
        fireEvent.change(search, { target: { value: '該当なし' } });
        expect(screen.getByText('検索に一致する対象がありません')).toBeTruthy();
        expect(screen.queryByRole('region', { name: /^予実の内訳：/ })).toBeNull();
        expect(screen.getByText('予定 2.00h')).toBeTruthy();
        expect(window.location.search).not.toContain(encodeURIComponent('該当なし'));
        clickExport();
        expect(await bytes(files[0].blob)).toBe(expectedCsv('職員A'));
        expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1);
    });

    it('labels premium hours in totals and the responsive table without changing the exported columns', async () => {
        const reply = fixture('職員A', '利用者A');
        if (!reply.ok) throw new Error('Invalid statistics fixture');
        reply.data.premiumTypes = [{
            id: 'overtime', name: '時間外', organization_id: 'org-a', display_order: 1,
            calc_method: 'additive', rate: 0.25, builtin_type: 'overtime', is_enabled: true,
            night_start_hour: null, night_end_hour: null, overtime_daily_threshold_hours: 1,
            overtime_weekly_threshold_hours: 40, variable_working_hours_enabled: false,
            variable_overtime_period: null, variable_overtime_threshold_hours: null,
            created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
        }];
        mocks.getStatisticsData.mockResolvedValue(reply);
        render(<StatisticsPage />);
        await screen.findAllByText('職員A');
        expect(screen.queryByText('予定 1.0h')).toBeNull();
        expect(screen.queryByRole('region', { name: /^予実の内訳：/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: '合計の内訳を確認' }));
        fireEvent.click(screen.getByRole('button', { name: '予実詳細を開く：職員A' }));
        for (const text of ['予定 1.0h', '実績 0.0h', '差異 -1.0h']) {
            expect(screen.getAllByText(text)).toHaveLength(2);
        }
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        clickExport();
        expect(await bytes(files[0].blob)).toEqual(
            '\uFEFF' + csvHeader + ',時間外予定(h),時間外実績(h),時間外差異(h)\n"職員A",2.00,0.00,0.00,0.00,0.00,-2.00,0,0,1.00,0.00,-1.00',
        );
    });

    it('releases each CSV URL after the click without refetching or changing the file', async () => {
        mocks.getStatisticsData.mockResolvedValue(fixture('職員A', '利用者A'));
        aggregateCalls.mockClear();
        render(<StatisticsPage />);
        await screen.findAllByText('職員A');
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        const displayedCalls = aggregateCalls.mock.calls.length;
        expect(displayedCalls).toBeGreaterThan(0);
        clickExport();
        clickExport();

        expect(files.map(file => file.name)).toEqual([
            '稼働集計_2026-12_スタッフ別.csv',
            '稼働集計_2026-12_スタッフ別.csv',
        ]);
        expect(objectUrls.size).toBe(2);
        expect(await Promise.all(files.map(file => bytes(file.blob)))).toEqual([
            expectedCsv('職員A'), expectedCsv('職員A'),
        ]);
        for (const cleanupDownload of afterDownload) cleanupDownload();
        expect(objectUrls.size).toBe(0);
        expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1);
        expect(aggregateCalls).toHaveBeenCalledTimes(displayedCalls);
    });

    it('does not export another tab until its displayed rows catch up, then keeps exact CSV format', async () => {
        mocks.getStatisticsData.mockResolvedValue(fixture('職員A', '利用者A'));
        const page = render(<StatisticsPage />);
        await screen.findAllByText('職員A');
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        clickExport();
        expect(files[0].name).toBe('稼働集計_2026-12_スタッフ別.csv');
        expect(await bytes(files[0].blob)).toBe(expectedCsv('職員A'));

        mocks.holdDeferred = true;
        fireEvent.click(screen.getByRole('tab', { name: '利用者別' }));
        expect(screen.getByRole('tab', { name: '利用者別' }).getAttribute('aria-selected')).toBe('true');
        expect(exportButton().disabled).toBe(true);
        clickExport();
        expect(files).toHaveLength(1);
        expect(screen.queryAllByText('職員A')).toHaveLength(0);

        mocks.holdDeferred = false;
        page.rerender(<StatisticsPage />);
        await screen.findAllByText('利用者A');
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        clickExport();
        expect(files[1].name).toBe('稼働集計_2026-12_利用者別.csv');
        expect(await bytes(files[1].blob)).toBe(expectedCsv('利用者A'));
    });

    it('does not export rows from the old month or a late request after switching months', async () => {
        const january = deferredReply();
        const february = deferredReply();
        mocks.getStatisticsData
            .mockResolvedValueOnce(fixture('旧月の職員', '旧月の利用者'))
            .mockImplementationOnce(() => january.promise)
            .mockImplementationOnce(() => february.promise);
        render(<StatisticsPage />);
        await screen.findAllByText('旧月の職員');

        mocks.holdDeferred = true;
        fireEvent.change(screen.getByLabelText('対象月'), { target: { value: '2027-01' } });
        expect(exportButton().disabled).toBe(true);
        clickExport();
        expect(files).toHaveLength(0);
        expect(screen.queryAllByText('旧月の職員')).toHaveLength(0);
        await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(2));

        mocks.holdDeferred = false;
        fireEvent.change(screen.getByLabelText('対象月'), { target: { value: '2027-02' } });
        await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(3));
        await act(async () => february.resolve(fixture('新しい月の職員', '新しい月の利用者', '2027-02')));
        await screen.findAllByText('新しい月の職員');
        await act(async () => january.resolve(fixture('遅れて返った職員', '遅れて返った利用者', '2027-01')));
        expect(screen.queryAllByText('遅れて返った職員')).toHaveLength(0);
        expect(exportButton().disabled).toBe(false);
        clickExport();
        expect(files).toHaveLength(1);
        expect(files[0].name).toBe('稼働集計_2027-02_スタッフ別.csv');
        expect(await bytes(files[0].blob)).toBe(expectedCsv('新しい月の職員'));
    });
    it('reuses the same aggregate across tabs without changing access to CSV or refetching', async () => {
        aggregateCalls.mockClear();
        mocks.getStatisticsData.mockResolvedValue(fixture('職員A', '利用者A', '2026-12', true));
        render(<StatisticsPage />);
        await screen.findAllByText('職員A');
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        const selectTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
        const downloadClient = async () => {
            await screen.findAllByText('利用者A');
            await waitFor(() => expect(exportButton().disabled).toBe(false));
            clickExport();
            expect(files.at(-1)?.name).toBe('稼働集計_2026-12_利用者別.csv');
            return bytes(files.at(-1)!.blob);
        };

        const initialAggregations = aggregateCalls.mock.calls.length;
        selectTab('利用者別');
        const clientWithoutPreview = await downloadClient();
        expect(clientWithoutPreview).toBe(expectedCsv('利用者A'));
        selectTab('スタッフ別');
        await screen.findAllByText('職員A');
        expect(aggregateCalls).toHaveBeenCalledTimes(initialAggregations);

        fireEvent.click(screen.getByRole('button', { name: '職員ID別の試算' }));
        await screen.findAllByText('職員A');
        expect(screen.queryByRole('button', { name: 'CSVダウンロード' })).toBeNull();
        const aggregationsAfterPreview = aggregateCalls.mock.calls.length;
        expect(aggregationsAfterPreview).toBeGreaterThan(initialAggregations);

        selectTab('利用者別');
        expect(await downloadClient()).toBe(clientWithoutPreview);
        selectTab('シフト差異');
        await screen.findAllByRole('link', { name: '実績作成' });
        expect(screen.queryByRole('button', { name: 'CSVダウンロード' })).toBeNull();
        selectTab('スタッフ別');
        await screen.findAllByText('職員A');
        expect(screen.getByRole('button', { name: '職員ID別の試算' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.queryByRole('button', { name: 'CSVダウンロード' })).toBeNull();
        expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1);
        expect(aggregateCalls).toHaveBeenCalledTimes(aggregationsAfterPreview);
    });

    it('uses the authorized segment assignment and exact record link only in the staff ID preview', async () => {
        const initial = fixture('同名', '利用者A', '2026-12', true);
        if (!initial.ok) throw new Error('synthetic fixture must succeed');
        const shift = initial.data.shiftsWithLinks[0];
        shift.end_at = '2026-12-04T07:00:00Z';
        shift.shift_staffs.push({ staff_id: 'staff-b', staffs: { name: '同名' } });
        shift.shift_segments = [
            { id: 'seg-a', sort_order: 0, start_at: shift.start_at, end_at: '2026-12-04T05:00:00Z',
                service_type: null, shift_segment_staffs: [{ staff_id: 'staff', staff: { name: '同名' } }], reports: [] },
            { id: 'seg-b', sort_order: 1, start_at: '2026-12-04T05:00:00Z', end_at: shift.end_at,
                service_type: null, shift_segment_staffs: [{ staff_id: 'staff-b', staff: { name: '同名' } }], reports: [] },
        ];
        mocks.getStatisticsData.mockResolvedValue(initial);
        render(<StatisticsPage />);

        const toggle = await screen.findByRole('button', { name: '職員ID別の試算' });
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        clickExport();
        const legacyCsv = `﻿${csvHeader}
"同名",8.00,0.00,0.00,0.00,0.00,-8.00,0,0`;
        expect(await bytes(files[0].blob)).toBe(legacyCsv);

        fireEvent.click(toggle);
        expect(screen.queryByRole('button', { name: 'CSVダウンロード' })).toBeNull();
        await screen.findByText('予定 4.00h');
        for (const [index, segment] of ['seg-a', 'seg-b'].entries()) {
            const names = await screen.findAllByText(`同名（同名 ${index + 1}）`);
            expect(names).toHaveLength(1); // One responsive row.
            const cell = names.find(node => node.closest('td'))!.closest('td')!;
            fireEvent.click(within(cell).getByRole('button', { name: `予実詳細を開く：同名（同名 ${index + 1}）` }));
            const detailLinks = await screen.findAllByRole('link', { name: /^実績作成：/ });
            expect(detailLinks.some(link => link.getAttribute('href') === `/app/record/client?shiftId=shift&segmentId=${segment}`)).toBe(true);
            fireEvent.click(within(cell).getByRole('button', { name: `予実詳細を閉じる：同名（同名 ${index + 1}）` }));
            await waitFor(() => expect(screen.queryAllByRole('link', { name: /^実績作成：/ })).toHaveLength(0));
        }

        fireEvent.click(toggle);
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        clickExport();
        expect(await bytes(files[1].blob)).toBe(legacyCsv);
        expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1);
    });

    it('labels a malformed segment plan as held without blocking other staff or the legacy CSV', async () => {
        const initial = fixture('保留職員', '利用者A', '2026-12', true);
        if (!initial.ok) throw new Error('synthetic fixture must succeed');
        const shift = initial.data.shiftsWithLinks[0];
        shift.shift_segments = [{
            id: 'outside', sort_order: 0, start_at: shift.start_at, end_at: '2026-12-04T06:00:00Z',
            service_type: null, shift_segment_staffs: [{ staff_id: 'staff', staff: { name: '保留職員' } }], reports: [],
        }];
        initial.data.shiftsWithLinks.push({
            ...shift, id: 'other', shift_segments: [],
            shift_staffs: [{ staff_id: 'other-staff', staffs: { name: '確認済職員' } }],
        });
        mocks.getStatisticsData.mockResolvedValue(initial);
        render(<StatisticsPage />);
        const toggle = await screen.findByRole('button', { name: '職員ID別の試算' });

        fireEvent.click(toggle);
        expect(await screen.findByText(/予定を確認できないシフトが1件/)).toBeTruthy();
        expect(within(screen.getByRole('table')).getByText('保留')).toBeTruthy();
        expect(screen.queryByRole('region', { name: /^予実の内訳：/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: '予実詳細を開く：保留職員' }));
        expect(within(screen.getByRole('region', { name: '予実の内訳：保留職員' })).getByText('保留')).toBeTruthy();
        expect(screen.getAllByText('確認済職員')).toHaveLength(1);
        expect(screen.getByText('予定 2.00h（確認済み分）')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'CSVダウンロード' })).toBeNull();

        fireEvent.click(screen.getByRole('tab', { name: '利用者別' }));
        expect(await screen.findByText('予定 4.00h')).toBeTruthy();
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        clickExport();
        expect(await bytes(files[0].blob)).toBe(`﻿${csvHeader}
"利用者A",4.00,0.00,0.00,0.00,0.00,-4.00,0,0`);
        expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1);
    });

    it('opens the selected month in formal attendance and only a verified staff ID in preview', async () => {
        const reply = fixture('同名', '利用者A', '2026-12', true);
        if (!reply.ok) throw new Error('synthetic fixture must succeed');
        const staffId = '40000000-0000-4000-8000-000000000001';
        const sameNameId = '40000000-0000-4000-8000-000000000002';
        reply.data.shiftsWithLinks[0].shift_staffs = [
            { staff_id: staffId, staffs: { name: '同名' } },
            { staff_id: sameNameId, staffs: { name: '同名' } },
        ];
        mocks.getStatisticsData.mockResolvedValue(reply);
        mocks.attendance = true;
        mocks.allStaffAttendance = true;
        const rendered = render(<StatisticsPage />);
        const monthly = await screen.findByRole('link', { name: '対象月の正式な勤務実績を確認' });
        const params = (link: HTMLElement) => Object.fromEntries(new URL(link.getAttribute('href')!, window.location.origin).searchParams);
        expect(params(monthly)).toEqual({ start: '2026-12-01', end: '2027-01-01', workMode: 'actuals' });
        fireEvent.click(screen.getByRole('button', { name: '予実詳細を開く：同名' }));
        expect(screen.queryByRole('link', { name: 'この職員の正式な勤務実績を確認' })).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: '職員ID別の試算' }));
        const first = await screen.findByRole('button', { name: '予実詳細を開く：同名（同名 1）' });
        fireEvent.click(first);
        const firstLink = await screen.findByRole('link', { name: 'この職員の正式な勤務実績を確認' });
        expect(params(firstLink)).toEqual({ start: '2026-12-01', end: '2027-01-01', workMode: 'actuals', staff: staffId });
        fireEvent.click(screen.getByRole('button', { name: '予実詳細を閉じる：同名（同名 1）' }));
        fireEvent.click(screen.getByRole('button', { name: '予実詳細を開く：同名（同名 2）' }));
        expect(params(await screen.findByRole('link', { name: 'この職員の正式な勤務実績を確認' }))).toMatchObject({ staff: sameNameId });

        // A delegated subset may open the same monthly work list, but the
        // unspecific menu permission must not advertise this individual's work.
        mocks.allStaffAttendance = false;
        rendered.rerender(<StatisticsPage />);
        expect(params(screen.getByRole('link', { name: '対象月の正式な勤務実績を確認' }))).toEqual({
            start: '2026-12-01', end: '2027-01-01', workMode: 'actuals',
        });
        expect(screen.queryByRole('link', { name: 'この職員の正式な勤務実績を確認' })).toBeNull();

        mocks.attendance = false;
        rendered.rerender(<StatisticsPage />);
        expect(screen.queryByRole('link', { name: '対象月の正式な勤務実績を確認' })).toBeNull();
        expect(screen.queryByRole('link', { name: 'この職員の正式な勤務実績を確認' })).toBeNull();
        expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1);
    });

    it('keeps the optional staff-ID view non-exportable and waits for the legacy view on exit', async () => {
        mocks.getStatisticsData.mockResolvedValue(fixture('職員A', '利用者A', '2026-12', true));
        const page = render(<StatisticsPage />);
        const preview = await screen.findByRole('button', { name: '職員ID別の試算' });
        await waitFor(() => expect(exportButton().disabled).toBe(false));

        fireEvent.click(preview);
        expect(screen.queryByRole('button', { name: 'CSVダウンロード' })).toBeNull();
        await waitFor(() => expect(preview.getAttribute('aria-pressed')).toBe('true'));
        await screen.findAllByText('職員A');

        mocks.holdDeferred = true;
        fireEvent.click(preview);
        expect(exportButton().disabled).toBe(true);
        clickExport();
        expect(files).toHaveLength(0);

        mocks.holdDeferred = false;
        page.rerender(<StatisticsPage />);
        await waitFor(() => expect(exportButton().disabled).toBe(false));
        clickExport();
        expect(await bytes(files[0].blob)).toBe(expectedCsv('職員A'));
    });
});

it('keeps a late workspace response out of both the current table and its CSV', async () => {
    const previous = deferredReply();
    const current = deferredReply();
    mocks.getStatisticsData.mockImplementationOnce(() => previous.promise)
        .mockImplementationOnce(() => current.promise);
    const page = render(<StatisticsPage />);
    await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1));
    mocks.org = 'org-b';
    page.rerender(<StatisticsPage />);
    await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(2));
    expect(mocks.getStatisticsData.mock.calls.map(([org]) => org)).toEqual(['org-a', 'org-b']);
    expect(exportButton().disabled).toBe(true);
    await act(async () => current.resolve(fixture('現職員', '現利用者')));
    await screen.findAllByText('現職員');
    await act(async () => previous.resolve(fixture('旧職員', '旧利用者')));
    expect(screen.queryAllByText('旧職員')).toHaveLength(0);
    clickExport();
    expect(files).toHaveLength(1);
    const csv = await bytes(files[0].blob);
    expect(csv).toContain('現職員');
    expect(csv).not.toContain('旧職員');
});
