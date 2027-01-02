'use server';

import { z } from 'zod';
import { asJson, asNullableRpcArg } from '@/types/json';
import { ExpectedActionError, sanitizeDbError, withActionResult } from '@/utils/errors';
import { assertOrgRole, createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import {
  adoptionInput, downloadInput, formerWindowInput, materialsInput, monthInput, outcome, period, register, settings, statements,
  target, termsInput, type Adoption, type Download, type FormerWindowInput, type Materials, type Period, type TermsInput,
} from '@/features/attendance/payroll/schema';
import { decodePayrollFile } from '@/features/attendance/payroll/verifiedCsv';
import { heldMessage, payrollResolution, periodOf, personLabel, rowKey } from '@/features/attendance/payroll/presentation';
import { payrollHref, payrollReturnQuery, periodKey, periodLabel } from '@/features/attendance/payroll/location';

function validated<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ExpectedActionError('VALIDATION_ERROR', '対象・期間・入力した値を確認してください。');
  return parsed.data;
}

function fail(error: { code?: string }): never {
  if (error.code === '42501') throw new ExpectedActionError('FORBIDDEN', 'この給与情報を扱う権限がありません。');
  if (error.code === '22023') throw new ExpectedActionError('VALIDATION_ERROR', '対象の職員と給与期間を確認してください。');
  throw sanitizeDbError(error, 'payroll');
}

// A list permission never authorizes a particular target. SQL independently
// resolves this scope and writes its audit in the same transaction.
async function session(org: string, scope: 'payroll_manage' | 'payroll_read' | 'payroll_settings' | 'own', staff?: string) {
  await assertOrgRole(org);
  validated(z.uuid(), org);
  if (staff !== undefined) validated(z.uuid(), staff);
  const db = await createSessionClient();
  const { data, error } = await db.rpc('read_attendance_access', { p_org: org, p_staff: staff });
  if (error) fail(error);
  const rights = z.object({
    own: z.boolean(), payroll_settings: z.boolean().optional(), payroll_manage: z.boolean(), payroll_read: z.boolean(),
    any_payroll_manage: z.boolean().optional(), any_payroll_read: z.boolean().optional(),
  }).parse(data);
  const list = staff === undefined && (scope === 'payroll_manage' || scope === 'payroll_read')
    && (rights.any_payroll_manage || (scope === 'payroll_read' && rights.any_payroll_read));
  if (!rights[scope] && !list) throw new ExpectedActionError('FORBIDDEN', '対象の業務を扱う権限がありません。');
  return db;
}

function periodArgs(p: Period) {
  return { p_staff: p.staffId, p_contract: p.contractId, p_start: p.periodStart, p_end: p.periodEnd };
}

export async function getPayrollTerms(org: string) {
  return withActionResult('payroll.terms', async () => {
    const db = await session(org, 'payroll_manage');
    const { data, error } = await db.rpc('read_payroll_terms', { p_org: org });
    if (error) fail(error);
    return settings.parse(data);
  });
}

export async function savePayrollTerms(org: string, input: TermsInput) {
  return withActionResult('payroll.saveTerms', async () => {
    const db = await session(org, 'payroll_manage', input?.staffId);
    const p = validated(termsInput, input);
    const { data, error } = await db.rpc('save_payroll_terms', {
      p_org: org, p_staff: p.staffId, p_contract: asNullableRpcArg(p.contractId),
      p_previous: asNullableRpcArg(p.previous), p_from: p.from, p_until: asNullableRpcArg(p.until),
      p_policy: asJson(p.nextTerm ? { nextTerm: p.nextTerm, policy: p.policy } : p.policy),
      p_reason: p.reason, p_request: p.request,
    });
    if (error) fail(error);
    return outcome.parse(data);
  });
}

export async function savePayrollFormerWindow(org: string, input: FormerWindowInput) {
  return withActionResult('payroll.formerWindow', async () => {
    const db = await session(org, 'payroll_settings');
    const p = validated(formerWindowInput, input);
    const { data, error } = await db.rpc('save_payroll_former_window', {
      p_org: org, p_staff: p.staffId, p_employment: p.employment,
      p_previous: asNullableRpcArg(p.previous), p_from: asNullableRpcArg(p.from), p_until: asNullableRpcArg(p.until),
      p_request: p.request,
    });
    if (error) fail(error);
    return outcome.parse(data);
  });
}

export async function getPayrollRegister(org: string, month: string) {
  return withActionResult('payroll.register', async () => {
    const db = await session(org, 'payroll_read');
    const { data, error } = await db.rpc('read_payroll_register', {
      p_org: org, p_month: validated(monthInput, month) + '-01',
    });
    if (error) fail(error);
    return register.parse(data);
  });
}

// Project the existing, scoped monthly register on the server; the settings
// menu needs neither amounts nor payroll policies. This is advisory guidance
// from the register (the individual reader still checks its current evidence).
export async function getPayrollSettingsBlockers(org: string, month: string, page: number) {
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) {
    return { ok: false as const, error: { code: 'VALIDATION_ERROR' as const, message: '表示するページを確認してください。' } };
  }
  const result = await getPayrollRegister(org, month);
  if (!result.ok) return result;
  const manageable = result.data.rows.filter(row => row.canManage);
  const blockers = !result.data.enabled ? [] : manageable.flatMap(row => {
    const resolution = payrollResolution(row.reason);
    if (row.state !== 'held' || !row.reason || row.reason === 'excluded'
      || !['conditions', 'employer', 'employment', 'rules'].includes(resolution)) return [];
    const period = periodOf(row);
    if (!period && row.reason !== 'terms') return [];
    const scope = { month, staff: row.staffId, filter: periodKey(row), page: 0,
      row: rowKey(row), statement: row.statementId ?? undefined };
    const editor = new URLSearchParams({ staff: row.staffId, month });
    if (period) editor.set('contract', period.contractId);
    const href = resolution === 'conditions'
      ? '/app/attendance-v2/settings/payroll?' + editor.toString() + '&' + payrollReturnQuery(scope)
      : payrollHref(scope);
    return [{ name: personLabel(row, manageable), period: periodLabel(scope.filter), reason: heldMessage(row.reason), href }];
  });
  const pageSize = 12;
  const total = blockers.length;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(total / pageSize) - 1));
  return { ok: true as const, data: { enabled: result.data.enabled,
    rows: blockers.slice(currentPage * pageSize, (currentPage + 1) * pageSize), total, page: currentPage } };
}

export async function getPayrollTarget(org: string, input: Period) {
  return withActionResult('payroll.target', async () => {
    const db = await session(org, 'payroll_read', input?.staffId);
    const { data, error } = await db.rpc('read_payroll_target', {
      p_org: org, ...periodArgs(validated(period, input)),
    });
    if (error) fail(error);
    return target.parse(data);
  });
}

// Web-only trial: no settings save, payroll adoption or external amount
// provider. The exact current target evidence is independently re-read in SQL.
export async function previewPayrollHourlyRate(org: string, input: Period & { pin: string; candidateRate: string }) {
  return withActionResult('payroll.rateComparison', async () => {
    const db = await session(org, 'payroll_manage', input?.staffId);
    const p = validated(period.extend({
      pin: z.string().regex(/^[a-f0-9]{64}$/), candidateRate: z.string().regex(/^[1-9][0-9]{0,8}$/)
        .refine(rate => Number(rate) <= 100000000),
    }), input);
    const { data, error } = await db.rpc('preview_payroll_hourly_rate', {
      p_org: org, ...periodArgs(p), p_expected_pin: p.pin, p_candidate_rate: p.candidateRate,
    });
    if (error) fail(error);
    const output = z.discriminatedUnion('state', [
      z.strictObject({ state: z.literal('held'), reason: z.string().max(100) }),
      z.strictObject({ state: z.literal('ready'), pin: z.literal(p.pin),
        currentRate: z.string().regex(/^[1-9][0-9]{0,8}(\.0+)?$/), candidateRate: z.literal(p.candidateRate),
        currentGrossYen: z.int().nonnegative(), candidateGrossYen: z.int().nonnegative(), differenceYen: z.int() }),
    ]).parse(data);
    if (output.state === 'ready' && output.candidateGrossYen - output.currentGrossYen !== output.differenceYen)
      throw new ExpectedActionError('VERSION_CONFLICT', '比較結果を確認できません。');
    return output;
  });
}

export async function savePayrollMaterials(org: string, input: Materials) {
  return withActionResult('payroll.materials', async () => {
    const db = await session(org, 'payroll_manage', input?.staffId);
    const p = validated(materialsInput, input);
    const { data, error } = await db.rpc('save_payroll_materials', {
      p_org: org, ...periodArgs(p), p_previous: asNullableRpcArg(p.previous), p_basis: p.basis,
      p_facts: asJson(p.facts), p_request: p.request,
    });
    if (error) fail(error);
    return outcome.parse(data);
  });
}

export async function applyPayrollOperation(org: string, input: Adoption) {
  return withActionResult('payroll.apply', async () => {
    const db = await session(org, 'payroll_manage', input?.staffId);
    const p = validated(adoptionInput, input);
    const { data, error } = await db.rpc('apply_payroll_operation', {
      p_org: org, ...periodArgs(p), p_statement: asNullableRpcArg(p.statementId),
      p_pin: p.pin, p_stage: p.stage, p_request: p.request,
    });
    if (error) fail(error);
    return outcome.parse(data);
  });
}

export async function downloadPayrollStatement(org: string, input: Download) {
  return withActionResult('payroll.download', async () => {
    const db = await session(org, 'payroll_manage', input?.staffId);
    const p = validated(downloadInput, input);
    const { data, error } = await db.rpc('download_payroll_statement', {
      p_org: org, p_staff: p.staffId, p_statement: p.statementId, p_issue: p.issue,
      p_prior: asNullableRpcArg(p.prior), p_request: p.request,
    });
    if (error) fail(error);
    const checked = outcome.safeParse(data);
    if (checked.success) return checked.data;
    const file = decodePayrollFile(p.statementId, data);
    if (!file) throw new ExpectedActionError('VERSION_CONFLICT', 'CSVの発行履歴を読み直し、発行済みの版から再取得してください。');
    return file;
  });
}

export async function getMyPayrollStatements(org: string, month: string | null) {
  return withActionResult('payroll.own', async () => {
    const db = await session(org, 'own');
    const { data, error } = await db.rpc('read_payroll_statements', {
      p_org: org, p_month: asNullableRpcArg<string>(month === null ? null : validated(monthInput, month) + '-01'),
      p_former: false,
    });
    if (error) fail(error);
    return statements.parse(data);
  });
}

export async function getFormerPayrollStatements() {
  return withActionResult('payroll.former', async () => {
    const before = await getAuthedUser();
    const db = await createSessionClient();
    const { data, error } = await db.rpc('read_payroll_statements', {
      p_org: asNullableRpcArg<string>(null), p_month: asNullableRpcArg<string>(null), p_former: true,
    });
    if (error) fail(error);
    const after = await getAuthedUser();
    if (before.id !== after.id || before.sessionId !== after.sessionId) {
      throw new ExpectedActionError('SESSION_EXPIRED', 'もう一度ログインしてください。');
    }
    return statements.parse(data);
  });
}
