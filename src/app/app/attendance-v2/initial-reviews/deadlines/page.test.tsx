// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PendingDeadlines from './page';
import { readDeadlines } from './readDeadlines';

const auth = vi.hoisted(() => ({
  enabled: vi.fn(() => true),
  workspace: vi.fn(async () => ({ actorId: 'review', organizationId: 'org', sessionId: 'session' })),
  rpc: vi.fn(),
}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: auth.enabled }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: auth.rpc }) }));
vi.mock('../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: auth.workspace }));

const event = { caseId: '31100000-0000-4000-8000-000000000001', workDate: '2028-05-02',
  dueAt: '2028-06-04T10:30:00+09:00', handover: false, correction: true, workedSeconds: 32400, breakSeconds: 0 };

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it.each([false, true])('does not deduct the missing break or approve on read (handover %s)', async handover => {
  auth.rpc.mockResolvedValue({ data: [{ ...event, handover }] });
  render(await PendingDeadlines());
  expect(screen.getByText(/暫定の実働 9時間0分/)).toBeTruthy();
  expect(screen.getByText(/休憩が1時間0分不足/)).toBeTruthy();
  expect(screen.getByText(/既読/)).toBeTruthy();
  const link = screen.getByRole('link', { name: handover ? /締め確認票/ : /審査する/ });
  expect(link.getAttribute('href')).toBe('/app/attendance-v2/' +
    (handover ? 'admin/closing/inbox' : 'initial-reviews/' + event.caseId + '/revision'));
  expect(auth.rpc).toHaveBeenCalledExactlyOnceWith('list_attendance_v2_review_deadlines', { p_organization_id: 'org' });
});

it('requires a live unchanged session for the full result and skips DB reads when disabled', async () => {
  auth.enabled.mockReturnValueOnce(false);
  expect(await readDeadlines()).toBeNull();
  expect(auth.rpc).not.toHaveBeenCalled();
  auth.workspace.mockResolvedValueOnce({ actorId: 'review', organizationId: 'org', sessionId: 'old' });
  auth.rpc.mockResolvedValueOnce({ data: [event] });
  expect(await readDeadlines()).toBeNull();
  auth.rpc.mockResolvedValueOnce({ data: [event, { ...event, breakSeconds: 86200 }] });
  expect(await readDeadlines()).toBeNull();
  auth.rpc.mockResolvedValueOnce({ data: [event], error: {} });
  expect(await readDeadlines()).toBeNull();
});
