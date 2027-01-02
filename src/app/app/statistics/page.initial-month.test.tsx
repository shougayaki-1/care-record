// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { getStatisticsData } from '@/app/actions/statistics';

const mocks = vi.hoisted(() => ({ getStatisticsData: vi.fn<typeof getStatisticsData>(), organizationId: 'synthetic-org' }));

vi.mock('@/features/attendance/AttendanceNavigation', () => ({ useAttendanceMenu: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock('@/context/WorkspaceContext', () => ({
    useWorkspace: () => ({ currentOrg: { id: mocks.organizationId }, loading: false }),
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/app/actions/statistics', () => ({ getStatisticsData: mocks.getStatisticsData }));

import StatisticsPage from './page';

const monthInput = () => screen.getByLabelText<HTMLInputElement>('対象月', { exact: true });

describe('statistics default month in JST', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        // No backend request and no asynchronous completion during the UI check.
        mocks.getStatisticsData.mockImplementation(() => new Promise(() => {}));
    });

    afterEach(() => {
        cleanup();
        mocks.getStatisticsData.mockReset();
        vi.useRealTimers();
    });

    it.each([
        ['2026-12-31T14:59:59.999Z', '2026-12', '2026-11-29T15:00:00.000Z', '2027-01-01T14:59:59.999Z'],
        ['2026-12-31T15:00:00.000Z', '2027-01', '2026-12-30T15:00:00.000Z', '2027-02-01T14:59:59.999Z'],
    ])('selects and fetches the JST month at %s', async (instant, expected, start, end) => {
        vi.setSystemTime(new Date(instant));
        render(<StatisticsPage />);
        expect(monthInput().value).toBe(expected);
        await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1));
        expect(mocks.getStatisticsData).toHaveBeenLastCalledWith('synthetic-org', start, end);
    });

    it('preserves the manually selected month across a JST month rollover', async () => {
        vi.setSystemTime(new Date('2026-12-31T14:59:59.999Z'));
        const page = render(<StatisticsPage />);
        await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1));
        fireEvent.change(monthInput(), { target: { value: '2026-10' } });

        vi.setSystemTime(new Date('2026-12-31T15:00:00.000Z'));
        page.rerender(<StatisticsPage />);

        expect(monthInput().value).toBe('2026-10');
        await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(2));
        expect(mocks.getStatisticsData).toHaveBeenLastCalledWith(
            'synthetic-org', '2026-09-29T15:00:00.000Z', '2026-11-01T14:59:59.999Z',
        );
    });

    it('fetches the manually selected month across a local DST boundary with the same JST padding', async () => {
        vi.setSystemTime(new Date('2026-12-18T08:00:00.000Z'));
        render(<StatisticsPage />);
        await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1));

        fireEvent.change(monthInput(), { target: { value: '2026-03' } });

        await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(2));
        expect(mocks.getStatisticsData).toHaveBeenLastCalledWith(
            'synthetic-org', '2026-02-27T15:00:00.000Z', '2026-04-01T14:59:59.999Z',
        );
    });
});

it('does not fetch a different organization for an MCP deep link', async () => {
    window.history.replaceState({}, '', '/app/statistics?mcpOrg=00000000-0000-4000-8000-000000000001&month=2026-12&view=client');
    try {
        render(<StatisticsPage />);
        expect(await screen.findByText(/MCPで選択した事業所へ切り替えてください/)).toBeTruthy();
        expect(mocks.getStatisticsData).not.toHaveBeenCalled();
    } finally {
        cleanup();
        window.history.replaceState({}, '', '/');
        mocks.getStatisticsData.mockReset();
    }
});

it('uses the explicit MCP month and view on the first fetch, without a current-month read', async () => {
    mocks.organizationId = '00000000-0000-4000-8000-000000000001';
    mocks.getStatisticsData.mockImplementation(() => new Promise(() => {}));
    window.history.replaceState({}, '', '/app/statistics?mcpOrg='+mocks.organizationId+'&month=2026-01&view=client');
    try {
        render(<StatisticsPage />);
        expect(monthInput().value).toBe('2026-01');
        expect(screen.getByRole('tab',{name:'利用者別'}).getAttribute('aria-selected')).toBe('true');
        await waitFor(() => expect(mocks.getStatisticsData).toHaveBeenCalledTimes(1));
        expect(mocks.getStatisticsData).toHaveBeenLastCalledWith(mocks.organizationId,'2025-12-30T15:00:00.000Z','2026-02-01T14:59:59.999Z');
    } finally {
        cleanup();
        mocks.organizationId = 'synthetic-org';
        window.history.replaceState({}, '', '/');
        mocks.getStatisticsData.mockReset();
    }
});
