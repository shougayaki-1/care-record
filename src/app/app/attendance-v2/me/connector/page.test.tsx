import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordConnectorChoice } from './choices';
import ConnectorChoices from './page';

const session = vi.hoisted(() => ({ rpc: vi.fn(), current: vi.fn(), overview: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./overviewChoices', () => ({ readMyOverviewChoices: session.overview, recordMyOverviewChoice: vi.fn(), readAdminOverviewChoices: async () => null, recordAdminOverviewChoice: vi.fn(), readPayrollStatusChoices: async () => null, readCurrentPayrollStatusChoices: async () => null, recordPayrollStatusChoice: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not available'); } }));
vi.mock('../readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: session.current }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => session }));

const office = '28600000-0000-4000-8000-000000000010';
const invitation = {
  id: '28600000-0000-4000-8000-000000000160', connector: '28600000-0000-4000-8000-000000000040',
  resource: '28600000-0000-4000-8000-000000000060', expires: '2027-01-02T03:00:00+00:00',
  purpose: 'leave-plan', confirmed: true, stopOnly: true,
};

async function page() {
  return renderToStaticMarkup(await ConnectorChoices({ searchParams: Promise.resolve({}) }));
}

describe('personal connector permissions', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    session.current.mockResolvedValue({ organizationId: office });
    session.overview.mockResolvedValue(null);
  });

  it('keeps a confirmed decision reachable when the office or OAuth connection is suspended', async () => {
    session.rpc.mockResolvedValueOnce({ data: [invitation] });
    const html = await page();
    expect(session.rpc).toHaveBeenCalledExactlyOnceWith('attendance_connector_choices', {
      p_org: office, p_permit: null, p_choice: 'list',
    });
    expect(html).toContain('照会不可（許可の停止のみ可能）');
    expect(html).not.toContain('期限内は繰り返し照会できます');
    expect(html).toContain('照会を停止する');
    expect(html).not.toContain('この資料の照会を許可する');
    session.rpc.mockResolvedValueOnce({ data: { state: 'stopped' } });
    expect(await recordConnectorChoice({ id: invitation.id, choice: 'stop' })).toBe(true);
    expect(session.rpc).toHaveBeenLastCalledWith('attendance_connector_choices', {
      p_org: office, p_permit: invitation.id, p_choice: 'stop',
    });
    session.rpc.mockResolvedValueOnce({ data: [] });
    expect(await page()).not.toContain(invitation.resource);
  });

  it('offers an explicit choice only for the selected office and fixed object', async () => {
    session.rpc.mockResolvedValueOnce({ data: [{ ...invitation, confirmed: false, stopOnly: false }] });
    const html = await page();
    expect(html).toContain('この資料の照会を許可する');
    expect(html).toContain('許可しない');
    expect(await recordConnectorChoice({ id: invitation.id, choice: 'confirm', office })).toBe(false);
    expect(session.rpc).toHaveBeenCalledTimes(1);
  });

  it('renders separate explicit session choices without widening an exact material permit', async () => {
    session.rpc.mockResolvedValueOnce({ data: [] });
    session.overview.mockResolvedValueOnce([{ session: invitation.id, client: invitation.connector,
      name: 'Synthetic AI', created: invitation.expires, attendance: true, statements: false }]);
    const html = await page();
    expect(html).toContain('本人の勤怠・公開明細一覧');
    expect(html).toContain('給与金額・内訳・支給情報はこの許可には含まれません');
    expect(html).toContain('name="purpose" value="attendance"');
    expect(html).toContain('name="purpose" value="statements"');
    expect(html).toContain('この接続に照会を許可する');
    expect(html).toContain('照会を停止する');
  });

  it('never renders a response with a value outside the invitation contract', async () => {
    session.rpc.mockResolvedValueOnce({ data: [{ ...invitation, grossYen: 12345 }] });
    await expect(page()).rejects.toThrow('not available');
    session.current.mockResolvedValueOnce(null);
    await expect(page()).rejects.toThrow('not available');
    expect(session.rpc).toHaveBeenCalledTimes(1);
  });
});
