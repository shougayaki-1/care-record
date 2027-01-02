// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { getStatisticsData } from '@/app/actions/statistics';

const mocks = vi.hoisted(() => ({ getStatisticsData: vi.fn<typeof getStatisticsData>() }));

vi.mock('@/features/attendance/AttendanceNavigation', () => ({ useAttendanceMenu: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/context/WorkspaceContext', () => ({
    useWorkspace: () => ({ currentOrg: { id: 'synthetic-org' }, loading: false }),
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
