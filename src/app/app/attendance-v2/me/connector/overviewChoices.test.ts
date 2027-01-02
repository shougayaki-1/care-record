import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readMyOverviewChoices, recordMyOverviewChoice, readAdminOverviewChoices, recordAdminOverviewChoice, readPayrollStatusChoices, recordPayrollStatusChoice } from './overviewChoices';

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
  it('separates owner attendance and exact payroll target consents', async()=>{
    const admin={session:oauth,client:connection.client,name:'Synthetic AI',created:connection.created,allowed:false};
    session.rpc.mockResolvedValueOnce({data:[admin]});
    expect(await readAdminOverviewChoices()).toEqual([admin]);
    expect(session.rpc).toHaveBeenLastCalledWith('mcp_personal_overview_choices',{
      p_org:office,p_session:null,p_purpose:'admin_attendance',p_choice:'list',
    });
    session.rpc.mockResolvedValueOnce({data:{state:'allowed'}});
    expect(await recordAdminOverviewChoice({session:oauth,choice:'allow'})).toBe(true);
    expect(session.rpc).toHaveBeenLastCalledWith('mcp_personal_overview_choices',{
      p_org:office,p_session:oauth,p_purpose:'admin_attendance',p_choice:'allow',
    });
    const target={staff:office,contract:oauth,start:'2027-01-01',end:'2027-02-01'};
    session.rpc.mockResolvedValueOnce({data:{targetName:'Synthetic',sessions:[admin]}});
    expect(await readPayrollStatusChoices(target)).toEqual({target,targetName:'Synthetic',sessions:[admin]});
    expect(await recordPayrollStatusChoice({session:oauth,choice:'allow'})).toBe(false);
    session.rpc.mockResolvedValueOnce({data:{state:'allowed'}});
    expect(await recordPayrollStatusChoice({...target,session:oauth,choice:'allow'})).toBe(true);
    expect(session.rpc).toHaveBeenLastCalledWith('mcp_admin_payroll_status_choice',{
      p_org:office,p_session:oauth,p_staff:office,p_contract:oauth,p_start:target.start,p_end:target.end,p_choice:'allow',
    });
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
