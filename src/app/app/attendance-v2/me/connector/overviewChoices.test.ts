import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readMyOverviewChoices, recordMyOverviewChoice } from './overviewChoices';

const session = vi.hoisted(() => ({ rpc: vi.fn(), current: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: session.current }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => session }));

const office = '85600000-0000-4000-8000-000000000002';
const oauth = '85600000-0000-4000-8000-000000000005';
const connection = { session: oauth, client: '85600000-0000-4000-8000-000000000003',
  name: 'Synthetic AI', created: '2027-01-02T03:00:00+00:00', attendance: false, statements: true };

describe('my overview Web consent', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    session.current.mockResolvedValue({ organizationId: office });
  });
  it('lists only the narrow choice shape through the selected active workspace', async () => {
    session.rpc.mockResolvedValueOnce({ data: [connection] });
    expect(await readMyOverviewChoices()).toEqual([connection]);
    expect(session.rpc).toHaveBeenCalledWith('mcp_personal_overview_choices', {
      p_org: office, p_session: null, p_purpose: null, p_choice: 'list',
    });
    session.rpc.mockResolvedValueOnce({ data: [{ ...connection, grossYen: 1000 }] });
    expect(await readMyOverviewChoices()).toBeNull();
  });
  it('requires explicit session and purpose, cannot grant for another supplied office', async () => {
    expect(await recordMyOverviewChoice({ session: oauth, purpose: 'attendance', choice: 'allow', organization_id: office })).toBe(false);
    expect(await recordMyOverviewChoice({ session: oauth, choice: 'allow' })).toBe(false);
    expect(session.rpc).not.toHaveBeenCalled();
    session.rpc.mockResolvedValueOnce({ data: { state: 'allowed' } });
    expect(await recordMyOverviewChoice({ session: oauth, purpose: 'attendance', choice: 'allow' })).toBe(true);
    expect(session.rpc).toHaveBeenCalledWith('mcp_personal_overview_choices', {
      p_org: office, p_session: oauth, p_purpose: 'attendance', p_choice: 'allow',
    });
    session.rpc.mockResolvedValueOnce({ data: { state: 'allowed' } });
    expect(await recordMyOverviewChoice({ session: oauth, purpose: 'statements', choice: 'stop' })).toBe(false);
  });
});
