// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InternalWorkRecord } from '@/app/actions/internalWork';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { FULL_PERMISSIONS } from '@/utils/permissions';

const { load, showToast } = vi.hoisted(() => ({ load: vi.fn(), showToast: vi.fn() }));
vi.mock('@/app/actions/internalWork', () => ({ getInternalWorkPageData: load }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({
  currentOrg: { id: 'synthetic-org', effectivePermissions: FULL_PERMISSIONS }, loading: false,
}) }));
vi.mock('@/utils/recordFeedUpdates', () => ({ subscribeRecordFeed: () => () => {} }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => null }));
vi.mock('@/components/internal-work/InternalWorkDialog', () => ({ default: () => null }));

import InternalWorkPage from './page';

const record = {
  id: 'synthetic-record', organization_id: 'synthetic-org', staff_id: 'synthetic-staff',
  title: '合成の内勤実績', work_type: 'meeting', start_at: '2026-12-31T14:55:00Z',
  end_at: '2026-12-31T15:05:00Z', work_hours: 0.25, status: 'approved', note: null,
  staffs: { name: '合成職員' },
} satisfies InternalWorkRecord;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type TestRecord = Omit<InternalWorkRecord, 'start_at' | 'end_at'> & {
  start_at?: string | null;
  end_at?: string | null;
};

function renderRecord(value: TestRecord = record) {
  load.mockResolvedValue({ ok: true, data: { records: [value], staffOptions: [] } });
  render(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);
}

describe('内勤履歴の保存済み日時', () => {
  it('lists the JST year rollover on the same actual read path', async () => {
    renderRecord();
    expect(await screen.findByText('合成の内勤実績')).toBeTruthy();
    expect(screen.getByText('2026/12/31 23:55:00 〜 2027/1/1 00:05')).toBeTruthy();
    expect(screen.getByText('合成職員')).toBeTruthy();
    expect(screen.getByText('承認済')).toBeTruthy();
    expect(screen.getByText('0.25h')).toBeTruthy();
    expect(load).toHaveBeenCalledExactlyOnceWith(
      'synthetic-org', new Date(2026, 11, 1).toISOString(), new Date(2026, 11, 31, 23, 59, 59, 999).toISOString(), null,
    );
  });

  it('keeps a compact end time when two stored offsets fall on the same JST date', async () => {
    renderRecord({ ...record, start_at: '2026-12-31T09:15:00+09:00', end_at: '2026-12-31T00:30:00+00:00' });
    expect(await screen.findByText('2026/12/31 9:15:00 〜 09:30')).toBeTruthy();
  });

  it.each([
    ['missing', null, undefined],
    ['uninterpretable', 'not-a-time', '2026-12-31T09:30:00'],
  ])('does not invent timestamps from %s values', async (_case, start_at, end_at) => {
    renderRecord({ ...record, start_at, end_at });
    expect(await screen.findByText('— 〜 —')).toBeTruthy();
  });

  it('preserves the date of a valid end when the start is absent', async () => {
    renderRecord({ ...record, start_at: null });
    expect(await screen.findByText('— 〜 2027/1/1 00:05')).toBeTruthy();
  });
});
