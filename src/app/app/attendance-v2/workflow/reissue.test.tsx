import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { pinWorkspace } from '../admin/identity/additional/additionalIdentityWeb';
import { workflowLinks } from './access';
import { resubmitReview, reviewRecovery } from './reissue';

const ports = vi.hoisted(() => ({ rpc: vi.fn(), scope: vi.fn(), enabled: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: ports.rpc }) }));
vi.mock('../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: ports.scope }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: ports.enabled }));

const id = (n: number) => '29100000-1000-4000-8000-' + String(n).padStart(12, '0');
const scope = { organizationId: id(1), actorId: id(2), sessionId: id(3) };
const pin = pinWorkspace(scope);
const application = { ticket: id(4), day: '2026-12-28', reason: 'expired', purpose: 'leave_effect' };

beforeEach(() => {
  vi.resetAllMocks();
  ports.scope.mockResolvedValue(scope);
  ports.enabled.mockReturnValue(true);
});

it('通常の一覧が空でも再申請が可能。閲覧だけでは処理しない', async () => {
  ports.rpc.mockResolvedValueOnce({ data: { rows: [], next: null, previous: null } })
    .mockResolvedValueOnce({ data: [application, { ...application, reason: 'reviewer', ticket: id(5) }] });
  const html = renderToStaticMarkup(<ThemeProvider theme={theme}>{await workflowLinks()}</ThemeProvider>);
  expect(html).toContain('期限切れ');
  expect(html).toContain('担当変更');
  expect(html).toContain('再申請する');
  expect(html).not.toContain(application.ticket);
  expect(ports.rpc.mock.calls.map(([name]) => name)).toEqual([
    'list_attendance_v2_workflow_page', 'list_attendance_v2_workflow_reissues',
  ]);
});

it('審査権限や別の業務を含む応答や取得中のセッション変更で再申請情報を表示しない', async () => {
  for (const extra of [{ reviewer: id(5) }, { purpose: 'gross_lines' }]) {
    ports.rpc.mockResolvedValueOnce({ data: [{ ...application, ...extra }] });
    expect(await reviewRecovery(pin)).toBeNull();
  }
  ports.scope.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, sessionId: id(6) });
  ports.rpc.mockResolvedValueOnce({ data: [application] });
  expect(await reviewRecovery(pin)).toBeNull();
});

it('元の案件だけを指定し、結果が同一案件、失効、作業先変更なら遷移しない', async () => {
  ports.enabled.mockReturnValueOnce(false);
  expect(await resubmitReview(id(4), pin)).toBeNull();
  expect(await resubmitReview(id(4), 'other')).toBeNull();
  expect(ports.rpc).not.toHaveBeenCalled();
  ports.rpc.mockResolvedValue({ data: { ticket: id(7) } });
  expect(await resubmitReview(id(4), pin)).toBe(id(7));
  expect(ports.rpc).toHaveBeenCalledExactlyOnceWith('reissue_attendance_v2_workflow', {
    p_org: scope.organizationId, p_ticket: id(4),
  });
  ports.rpc.mockResolvedValueOnce({ data: { ticket: id(4) } });
  expect(await resubmitReview(id(4), pin)).toBeNull();
  ports.scope.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, organizationId: id(8) });
  expect(await resubmitReview(id(4), pin)).toBeNull();
});
