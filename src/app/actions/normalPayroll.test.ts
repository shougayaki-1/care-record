import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyPayrollOperation, downloadPayrollStatement, getFormerPayrollStatements, getPayrollTarget,
  getPayrollRegister, getPayrollSettingsBlockers, getMyPayrollStatements,
} from './normalPayroll';

const client = vi.hoisted(() => ({
  rpc: vi.fn(), auth: vi.fn(), role: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/utils/supabase/auth', () => ({
  assertOrgRole: client.role, getAuthedUser: client.auth, createSessionClient: async () => ({ rpc: client.rpc }),
}));
const org = randomUUID();
const request = randomUUID();
const session = { id: randomUUID(), sessionId: randomUUID() };
const scoped = { payroll_manage: false, payroll_read: true, own: true, any_payroll_manage: true };
const period = { staffId: randomUUID(), contractId: randomUUID(), periodStart: '2025-12-16', periodEnd: '2026-01-16' };

beforeEach(() => {
  vi.resetAllMocks();
  client.role.mockResolvedValue({ role: 'member', userId: session.id });
  client.auth.mockResolvedValue(session);
  client.rpc.mockResolvedValueOnce({ data: scoped });
});

describe('payroll permission boundaries', () => {
  it('checks only target-specific management, even if this staff is self and another grant exists', async () => {
    const result = await applyPayrollOperation(org, { ...period, request, statementId: null, stage: 'review', pin: 'a'.repeat(64) });
    expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith('read_attendance_access', { p_org: org, p_staff: period.staffId });
  });

  it('does not hand a reader a document even when they know the id', async () => {
    const result = await downloadPayrollStatement(org, {
      staffId: period.staffId, statementId: randomUUID(), request, issue: false, prior: randomUUID(),
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it('binds target reads to exact half-open dates and sanitizes failed authorization', async () => {
    client.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'private' } });
    const result = await getPayrollTarget(org, period);
    expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(JSON.stringify(result)).not.toContain('private');
    expect(client.rpc).toHaveBeenLastCalledWith('read_payroll_target', {
      p_org: org, p_staff: period.staffId, p_contract: period.contractId,
      p_start: period.periodStart, p_end: period.periodEnd,
    });
  });

  it('validates the month before a registry query', async () => {
    expect(await getPayrollRegister(org, '2027-13')).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it('projects only scoped, actionable settings blockers without returning monetary values or payroll details', async () => {
    const { staffId, contractId, periodStart, periodEnd } = period;
    const base = { staffId, name: '合成職員', groupName: null, canManage: true, canOpenWork: true, state: 'held' };
    client.rpc.mockResolvedValueOnce({ data: { enabled: true, rows: [
      { ...base, reason: 'terms' },
      { ...base, contractId, periodStart, periodEnd, reason: 'premium', confirmed: 123456, calculated: 789123 },
      { ...base, contractId, periodStart, periodEnd, reason: 'rules' },
      { ...base, name: '閲覧のみ', staffId: randomUUID(), canManage: false, reason: 'terms' },
      { ...base, contractId, periodStart, periodEnd, reason: 'unsealed' },
      { ...base, contractId, periodStart, periodEnd, reason: 'future' },
      { ...base, reason: 'excluded' },
    ] } });
    const result = await getPayrollSettingsBlockers(org, '2026-01', 0);
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error('unexpected failed read');
    expect(result.data.rows).toHaveLength(3);
    expect(result.data.rows[0]).toEqual({
      name: base.name, period: '期間未設定', reason: expect.stringContaining('給与条件'), href: expect.stringContaining('/app/attendance-v2/settings/payroll?'),
    });
    expect(result.data.rows[0].href).toContain('payrollRow=' + encodeURIComponent(staffId + '///'));
    expect(result.data.rows[1].href).toContain('contract=' + contractId);
    expect(result.data.rows[2].href).toContain('/app/attendance-v2/payroll?');
    expect(JSON.stringify(result)).not.toMatch(/123456|789123|閲覧のみ|confirmed|calculated|pin/);
    expect(client.rpc).toHaveBeenCalledTimes(2);
    expect(client.rpc).toHaveBeenLastCalledWith('read_payroll_register', { p_org: org, p_month: '2026-01-01' });
  });

  it('does not claim active blockers from paused payroll or extend register read permission', async () => {
    client.rpc.mockResolvedValueOnce({ data: { enabled: false, rows: [
      { staffId: period.staffId, name: '合成職員', groupName: null, canManage: true, canOpenWork: true, state: 'held', reason: 'terms' },
    ] } });
    expect(await getPayrollSettingsBlockers(org, '2026-01', 0)).toEqual({ ok: true, data: {enabled:false,rows:[],total:0,page:0} });
    client.rpc.mockReset().mockResolvedValueOnce({ data: { own: true, payroll_manage: false, payroll_read: false } });
    expect(await getPayrollSettingsBlockers(org, '2026-01', 0)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it('bounds the explicit settings check response to 12 with an exact authorized total', async () => {
    const rows = Array.from({length:25}, (_,i) => ({staffId:randomUUID(), name:'合成職員'+i, groupName:null,
      canManage:i!==24,canOpenWork:true,state:'held', reason:'terms'}));
    client.rpc.mockResolvedValueOnce({data:{enabled:true,rows}});
    const second = await getPayrollSettingsBlockers(org, '2026-01', 1);
    expect(second).toMatchObject({ok:true,data:{page:1,total:24,enabled:true}});
    if (!second.ok) throw Error('read failed');
    expect(second.data.rows).toHaveLength(12);
    expect(second.data.rows[0].name).toBe('合成職員12');
    expect(second.data.rows[11].name).toBe('合成職員23');
    expect(client.rpc).toHaveBeenCalledTimes(2);
  });

  it('never reads manager details to show the employee view', async () => {
    client.rpc.mockResolvedValueOnce({ data: [] });
    expect(await getMyPayrollStatements(org, '2027-01')).toEqual({ ok: true, data: [] });
    expect(client.rpc).toHaveBeenLastCalledWith('read_payroll_statements', { p_org: org, p_month: '2027-01-01', p_former: false });
  });

  it('former access uses no selected office and cannot cross a session change', async () => {
    client.rpc.mockReset().mockResolvedValueOnce({ data: [] });
    client.auth.mockResolvedValueOnce(session).mockResolvedValueOnce({ ...session, sessionId: randomUUID() });
    expect(await getFormerPayrollStatements()).toMatchObject({ ok: false, error: { code: 'SESSION_EXPIRED' } });
    expect(client.role).not.toHaveBeenCalled();
    expect(client.rpc).toHaveBeenCalledWith('read_payroll_statements', { p_org: null, p_month: null, p_former: true });
  });
});
