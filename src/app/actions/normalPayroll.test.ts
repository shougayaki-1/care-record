import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyPayrollOperation, downloadPayrollStatement, getFormerPayrollStatements, getPayrollTarget,
  getPayrollRegister, getMyPayrollStatements,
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
