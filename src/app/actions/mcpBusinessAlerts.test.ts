import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.auth, createSessionClient: async () => ({ rpc: mocks.rpc }) }));
import { getBusinessAlertPreferences, setBusinessAlertPreferences } from './mcpBusinessAlerts';
const id = '10000000-0000-4000-8000-000000000001';
const settings = { enabled: true, frequency: 'daily' as const, pending_reports: true, unassigned_shifts: false };
beforeEach(() => { vi.clearAllMocks(); mocks.auth.mockResolvedValue({ id }); });
it('refuses invalid or empty enabled preferences before accessing the database', async () => {
  expect((await setBusinessAlertPreferences(id, { ...settings, pending_reports: false })).ok).toBe(false);
  expect((await getBusinessAlertPreferences('bad')).ok).toBe(false);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('does not expose details when notification permission is denied', async () => {
  mocks.rpc.mockResolvedValue({ error: { code: '42501', message: 'private detail' }, data: null });
  const result = await setBusinessAlertPreferences(id, settings);
  expect(result.ok).toBe(false);
  expect(JSON.stringify(result)).not.toContain('private detail');
});

it('uses the atomic candidate guard, not ordinary unpinned setter',async()=>{
 const expected={enabled:false,frequency:'daily' as const,pending_reports:false,unassigned_shifts:false};
 mocks.rpc.mockResolvedValue({data:null,error:null});
 const result=await setBusinessAlertPreferences(id,settings,expected);
 expect(result.ok).toBe(true);
 expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('apply_business_alert_candidate',{
   p_organization_id:id,p_enabled:true,p_frequency:'daily',p_pending_reports:true,p_unassigned_shifts:false,p_expected:expected,
 });
});
it('reports stale candidate without fallback to ordinary save',async()=>{
 const expected={enabled:false,frequency:'daily' as const,pending_reports:false,unassigned_shifts:false};
 mocks.rpc.mockResolvedValue({data:null,error:{code:'22023',message:'alert_candidate_changed'}});
 const result=await setBusinessAlertPreferences(id,settings,expected);
 expect(result.ok).toBe(false);
 expect(mocks.rpc).toHaveBeenCalledTimes(1);
 expect(mocks.rpc.mock.calls[0][0]).toBe('apply_business_alert_candidate');
});
