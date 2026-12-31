'use server';

import { z } from 'zod';
import { payrollAccessLevel, payrollAccountPermission, type PayrollAccessLevel } from '@/features/attendance-payroll/accountPermission';
import { assertOwner, createSessionClient } from '@/utils/supabase/auth';
import { ExpectedActionError, sanitizeDbError, withActionResult } from '@/utils/errors';

const orgSchema = z.uuid();
const changeSchema = z.object({ orgId: orgSchema, membershipId: z.uuid(), expected: payrollAccessLevel, next: payrollAccessLevel });

function actionError(error: { code?: string; message?: string }, context: string, organizationId: string): never {
  if (error.message === 'payroll_permission_denied') {
    throw new ExpectedActionError('FORBIDDEN', 'この給与権限を管理することはできません');
  }
  if (error.message === 'payroll_permission_changed') {
    throw new ExpectedActionError('VERSION_CONFLICT', '給与権限が変更されています。最新の設定を確認してください');
  }
  throw sanitizeDbError(error, context, { organizationId });
}

export async function listPayrollAccountPermissions(orgId: string) {
  return withActionResult('listPayrollAccountPermissions', async () => {
    if (!orgSchema.safeParse(orgId).success) throw new ExpectedActionError('VALIDATION_ERROR', '事業所が不正です');
    await assertOwner(orgId);
    const client = await createSessionClient();
    const { data, error } = await client.rpc('list_attendance_payroll_account_permissions', { p_org: orgId });
    if (error) actionError(error, 'attendance.payroll.permission_list', orgId);
    return payrollAccountPermission.array().parse(data);
  });
}

export async function savePayrollAccountPermission(orgId: string, membershipId: string, expected: PayrollAccessLevel, next: PayrollAccessLevel) {
  return withActionResult('savePayrollAccountPermission', async () => {
    const input = changeSchema.safeParse({ orgId, membershipId, expected, next });
    if (!input.success) throw new ExpectedActionError('VALIDATION_ERROR', '給与権限の入力を確認してください');
    await assertOwner(orgId);
    const client = await createSessionClient();
    const { data, error } = await client.rpc('set_attendance_payroll_account_permission', {
      p_org: orgId, p_membership: membershipId, p_expected: expected, p_next: next,
    });
    if (error) actionError(error, 'attendance.payroll.permission_set', orgId);
    const confirmed = payrollAccessLevel.parse(data);
    if (confirmed !== next) throw sanitizeDbError(null, 'attendance.payroll.permission_readback', { organizationId: orgId });
    return confirmed;
  });
}
