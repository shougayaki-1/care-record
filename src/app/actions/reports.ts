'use server';
import { z } from 'zod';
import type { ActionResult } from '@/types/actionResult';

import { withActionResult } from '@/utils/errors';
import { sanitizeRpcError } from '@/utils/supabase/rpcErrors';

import { ExpectedActionError, sanitizeDbError, sanitizeExternalError } from '@/utils/errors';

import { recordAuditEvent } from '@/utils/supabase/audit';
import { assertOrgPermission, assertOrgRole, assertRecordPermission, createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { sanitizeUploadedImage } from '@/utils/uploadSecurity';
import { recoverReportImageThroughMachine, storeReportImageThroughMachine, type ReportImageRecoveryState } from '@/utils/reportImageMachineWriter';
import { isReportImageRecoveryEnabled } from '@/lib/env/server';
import { logError } from '@/utils/log';
import { MODEL_NAME } from '@/lib/ai/model';
import { asJson, asJsonRecord, asNullableRpcArg } from '@/types/json';

// Identifiers from the versioned/authorized report RPCs. Schema/transport errors stay unexpected.
function reportRpcError(error: { code?: string; message?: string }, context: string) {
  return sanitizeRpcError(error, context, [
    { databaseCode: 'P0001', databaseMessage: 'authentication_required', code: 'SESSION_EXPIRED', message: 'セッションの有効期限が切れました。再度ログインしてください' },
    { databaseCode: 'P0001', databaseMessage: 'access_denied', code: 'FORBIDDEN', message: '記録にアクセスできません' },
    { databaseCode: '42501', databaseMessage: 'permission_denied', code: 'FORBIDDEN', message: 'この操作を行う権限がありません' },
    { databaseCode: 'P0001', databaseMessage: 'report_not_found', code: 'NOT_FOUND', message: '対象の記録が見つかりません' },
    { databaseCode: 'P0001', databaseMessage: 'correction_reason_required', code: 'VALIDATION_ERROR', message: '訂正理由を入力してください' },
    { databaseCode: 'P0001', databaseMessage: 'approved_report_locked', code: 'FORBIDDEN', message: '承認済み記録は訂正手続きで更新してください' },
    { databaseCode: 'P0001', databaseMessage: 'idempotency_key_reused', code: 'VALIDATION_ERROR', message: '同じ保存キーで入力内容が変更されています。入力を変更して保存し直してください。' },
    { databaseCode: '22023', databaseMessage: 'invalid_autosave', code: 'VALIDATION_ERROR', message: '自動保存の内容を確認してください' },
    { databaseCode: '22023', databaseMessage: 'invalid_or_inaccessible_reports', code: 'VALIDATION_ERROR', message: '対象の記録の状態またはアクセス権を確認してください' },
  ]);
}

type ReportStatus = 'draft' | 'pending' | 'approved' | 'remanded';

export type MyReportHistoryResult = {
  status: 'ok' | 'staff_mapping_missing';
  items: Array<{
    id: string;
    start_at: string;
    status: 'pending' | 'approved' | 'remanded';
    client_id: string;
    authorId?: string;
    clients: { name: string } | null;
  }>;
};

/** Returns only reports where the logged-in user is an actual service staff.
 * `helper_id` is the report author, so it must not be used for this view. */
export async function getMyReportHistory(
  organizationId: string,
  options: { startAt?: string; endAt?: string; limit?: number } = {},
): Promise<ActionResult<MyReportHistoryResult>> {
  return withActionResult('getMyReportHistory', async () => {
    const { userId } = await assertOrgRole(organizationId);
    const supabase = await createSessionClient();
    const { data: staff, error: staffError } = await supabase
      .from('staffs')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .maybeSingle();
    if (staffError) throw sanitizeDbError(staffError, 'action.reports');
    if (!staff) return { status: 'staff_mapping_missing', items: [] };

    let query = supabase
      .from('reports')
      .select('id, start_at, status, client_id, helper_id, clients!inner(name, organization_id), report_actual_staffs!inner(staff_id)')
      .eq('clients.organization_id', organizationId)
      .eq('report_actual_staffs.staff_id', staff.id)
      .is('deleted_at', null)
      .neq('status', 'draft')
      .order('start_at', { ascending: false }).order('id')
      .limit(Math.min(Math.max(options.limit ?? 100, 1), 100));
    if (options.startAt) query = query.gte('start_at', options.startAt);
    if (options.endAt) query = query.lt('start_at', options.endAt);
    const { data, error } = await query;
    if (error) throw sanitizeDbError(error, 'action.reports');
    return {
      status: 'ok',
      items: (data ?? []).map((report) => ({
        id: report.id,
        start_at: report.start_at ?? '',
        status: report.status as 'pending' | 'approved' | 'remanded',
        client_id: report.client_id,
        authorId: report.helper_id,
        clients: Array.isArray(report.clients) ? (report.clients[0] ?? null) : report.clients,
      })),
    };
  });
}

export type SaveReportInput = {
  organizationId: string;
  reportId?: string | null;
  clientId: string;
  shiftId?: string | null;
  segmentId?: string | null;
  actualServiceTypeId?: string | null;
  actualStaffs?: { staff_id: string; staff_role_id?: string | null }[];
  startAt: string;
  endAt: string;
  status: ReportStatus;
  values: Record<string, unknown>;
  expectedVersion: number;
  idempotencyKey: string;
  correctionReason?: string | null;
  auditSource?: 'ai_import';
  auditModel?: string;
  auditFileCount?: number;
};

export type ReportAutosaveInput = {
  organizationId: string;
  clientId: string;
  reportId?: string | null;
  draftKey: string;
  baseContentRevision?: number | null;
  autosaveRevision: number;
  payload: Record<string, unknown>;
};

// A pasted ordinary-form candidate carries no permission proof. Recheck the
// exact Web target and assignment before applying it to the user's form state.
export async function verifyRecordPrefillTarget(organizationId:string,clientId:string,reportId:string|null,expectedVersion:number,status:string) {
  return withActionResult('verifyRecordPrefillTarget',async()=>{
    if(!z.guid().safeParse(organizationId).success||!z.guid().safeParse(clientId).success||(reportId!==null&&!z.guid().safeParse(reportId).success))
      throw new ExpectedActionError('VALIDATION_ERROR','候補の対象を確認してください');
    await assertRecordPermission(organizationId,'view',{clientId,reportId});
    await assertRecordPermission(organizationId,reportId?'edit':'create',{clientId,reportId});
    if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0||(!reportId&&(expectedVersion!==0||status!=='new'))||
      (reportId&&!['draft','pending','remanded'].includes(status)))throw new ExpectedActionError('VALIDATION_ERROR','候補の対象と版を確認してください');
    if(reportId){
      const session=await createSessionClient();
      const {data,error}=await session.from('reports').select('id, client_id, current_version, status').eq('id',reportId).eq('client_id',clientId).is('deleted_at',null).maybeSingle();
      if(error)throw sanitizeDbError(error,'action.reports.prefill-target');
      if(data?.id!==reportId||data.client_id!==clientId||data.current_version!==expectedVersion||data.status!==status)
        throw new ExpectedActionError('VERSION_CONFLICT','記録の状態が変わりました。再読込して候補を確認してください。');
    }
    return {authorized:true};
  });
}

/** Stores private, recoverable form state without changing a submitted report. */
export async function saveReportAutosave(input: ReportAutosaveInput) {
  return withActionResult('saveReportAutosave', async () => {
    await assertRecordPermission(input.organizationId, 'edit', {
      clientId: input.clientId,
      reportId: input.reportId || null,
    });
    if (!/^[0-9a-f-]{36}$/i.test(input.draftKey)) throw new ExpectedActionError('VALIDATION_ERROR', '下書き識別子が不正です');
    if (!Number.isInteger(input.autosaveRevision) || input.autosaveRevision < 0) throw new ExpectedActionError('VALIDATION_ERROR', '自動保存の版番号が不正です');
    if (JSON.stringify(input.payload).length > 1_000_000) throw new ExpectedActionError('VALIDATION_ERROR', '自動保存の内容が大きすぎます');
    const supabase = await createSessionClient();
    const { data, error } = await supabase.rpc('save_report_autosave_authorized', {
      p_organization_id: input.organizationId, p_client_id: input.clientId,
      p_report_id: asNullableRpcArg(input.reportId), p_draft_key: input.draftKey,
      p_base_content_revision: asNullableRpcArg(input.baseContentRevision),
      p_autosave_revision: input.autosaveRevision, p_payload: asJson(input.payload),
    });
    if (error) throw reportRpcError(error, 'action.reports.save_report_autosave_authorized');
    return data as { saved: boolean; stale: boolean; savedAt: string | null };
  });
}

export async function loadReportAutosave(organizationId: string, draftKey: string) {
  return withActionResult('loadReportAutosave', async () => {
    await assertOrgRole(organizationId);
    const supabase = await createSessionClient();
    const { data, error } = await supabase.rpc('load_report_autosave_authorized', { p_organization_id: organizationId, p_draft_key: draftKey });
    if (error) throw reportRpcError(error, 'action.reports.load_report_autosave_authorized');
    const autosave = asJsonRecord(data);
    if (autosave && typeof autosave.client_id === 'string') {
      await assertRecordPermission(organizationId, 'edit', { clientId: autosave.client_id, reportId: typeof autosave.report_id === 'string' ? autosave.report_id : null });
    }
    return autosave as {
      client_id?: string;
      report_id?: string | null;
      base_content_revision?: number | null;
      payload?: Record<string, unknown>;
      autosave_revision?: number;
    } | null;
  });
}

export async function discardReportAutosave(organizationId: string, draftKey: string) {
  return withActionResult('discardReportAutosave', async () => {
    await assertOrgRole(organizationId);
    const supabase = await createSessionClient();
    const { error } = await supabase.rpc('discard_report_autosave_authorized', { p_organization_id: organizationId, p_draft_key: draftKey });
    if (error) throw reportRpcError(error, 'action.reports.discard_report_autosave_authorized');
    return { success: true };
  });
}

const saveReceipt = z.object({
  recordId: z.guid(),
  revisionId: z.guid(),
  version: z.int().positive(),
  replayed: z.boolean(),
});

export async function saveReport(input: SaveReportInput) {
  return withActionResult('saveReport', async () => {
    const user = await getAuthedUser();
    const startAt = new Date(input.startAt);
    const endAt = new Date(input.endAt);
    if (!Number.isFinite(startAt.getTime()) || !Number.isFinite(endAt.getTime()) || endAt <= startAt) {
      throw new ExpectedActionError('VALIDATION_ERROR', '開始・終了日時が不正です');
    }
    if (JSON.stringify(input.values).length > 1_000_000) {
      throw new ExpectedActionError('VALIDATION_ERROR', '記録内容が大きすぎます');
    }
    const expenses = input.values.travel_expenses;
    if (!(input.status === 'draft' && expenses === undefined) && (!Array.isArray(expenses) || expenses.length !== (input.actualStaffs ?? []).length)) {
      throw new ExpectedActionError('VALIDATION_ERROR', 'スタッフ別の交通費が不正です');
    }
    const staffIds = new Set((input.actualStaffs ?? []).map((staff) => staff.staff_id));
    if (input.status !== 'draft' && staffIds.size === 0) throw new ExpectedActionError('VALIDATION_ERROR', '担当スタッフを選択してください');
    const expenseIds = new Set<string>();
    let expenseTotal = 0;
    for (const row of Array.isArray(expenses) ? expenses : []) {
      if (!row || typeof row !== 'object' || typeof row.staff_id !== 'string' || !staffIds.has(row.staff_id) || expenseIds.has(row.staff_id)) {
        throw new ExpectedActionError('VALIDATION_ERROR', 'スタッフ別の交通費が不正です');
      }
      expenseIds.add(row.staff_id);
      if (!['car', 'public_transport', 'other', 'none'].includes(row.method)
        || typeof row.staff_name !== 'string' || row.staff_name.length > 100
        || (row.amount_yen !== null && (!Number.isInteger(row.amount_yen) || row.amount_yen < 0 || row.amount_yen > 100000))
        || (input.status !== 'draft' && row.amount_yen === null)
        || (row.method === 'none' && row.amount_yen !== 0)) {
        throw new ExpectedActionError('VALIDATION_ERROR', 'スタッフ別の交通費が不正です');
      }
      expenseTotal += row.amount_yen ?? 0;
    }
    if (expenses !== undefined && expenseTotal !== input.values.travel_cost_yen) throw new ExpectedActionError('VALIDATION_ERROR', '交通費合計が不正です');
    const supabase = await createSessionClient();
    let safeValues = input.values;
    if (Array.isArray(expenses) && staffIds.size > 0) {
      const { data: staffRows, error: staffError } = await supabase.from('staffs')
        .select('id, name')
        .eq('organization_id', input.organizationId)
        .in('id', [...staffIds]);
      if (staffError) throw sanitizeDbError(staffError, 'action.reports.staffs');
      if ((staffRows ?? []).length !== staffIds.size) throw new ExpectedActionError('VALIDATION_ERROR', '担当スタッフを確認できませんでした');
      const names = new Map((staffRows ?? []).map((staff) => [staff.id, staff.name]));
      safeValues = {
        ...input.values,
        travel_expenses: expenses.map((row) => ({ ...row, staff_name: names.get(row.staff_id) })),
      };
    }
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 0) {
      throw new ExpectedActionError('VALIDATION_ERROR', '記録の版番が不正です');
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.idempotencyKey)) {
      throw new ExpectedActionError('VALIDATION_ERROR', '冗等性キーが不正です');
    }
    const { data: saved, error } = await supabase.rpc('save_report_versioned', {
      p_organization_id: input.organizationId,
      p_report_id: asNullableRpcArg(input.reportId),
      p_client_id: input.clientId,
      p_shift_id: asNullableRpcArg(input.shiftId),
      p_segment_id: asNullableRpcArg(input.segmentId),
      p_start_at: input.startAt,
      p_end_at: input.endAt,
      p_status: input.status,
      p_values: asJson(safeValues),
      p_expected_version: input.expectedVersion,
      p_idempotency_key: input.idempotencyKey,
      p_session_id: user.sessionId,
      p_actual_service_type_id: asNullableRpcArg(input.actualServiceTypeId),
      p_actual_staffs: asJson(input.actualStaffs ?? []),
      p_correction_reason: asNullableRpcArg(input.correctionReason?.trim()),
    });
    // A replay returns the original receipt before the RPC checks the current version.
    const receipt = saveReceipt.safeParse(saved);
    if (error !== null || !receipt.success
      || (input.reportId != null && receipt.data.recordId.toLowerCase() !== input.reportId.toLowerCase())
      || (!receipt.data.replayed && receipt.data.version <= input.expectedVersion)) {
      await recordAuditEvent({ organizationId: input.organizationId, actorId: user.id, action: 'report.save',
        resourceType: 'report', resourceId: input.reportId || null, outcome: 'failure', sessionId: user.sessionId,
        details: { attemptedStatus: input.status, errorType: error?.code || 'unknown' },
      });
      if (error?.code === 'CR409') {
        throw new ExpectedActionError('VERSION_CONFLICT', '他の利用者がこの記録を更新しました。入力内容は保持しています。再読み込みして差分を確認してください。');
      }
      if (error) throw reportRpcError(error, 'action.reports.save');
      throw new Error('記録を保存できませんでした');
    }
    const result = receipt.data;
    const savedReportId = result.recordId;

    if (input.status === 'draft' && input.auditSource === 'ai_import') {
      await recordAuditEvent({
        organizationId: input.organizationId,
        actorId: user.id,
        action: 'ai_draft.created',
        resourceType: 'report',
        resourceId: savedReportId,
        sessionId: user.sessionId,
        details: {
          source: 'ai_import',
          model: input.auditModel || MODEL_NAME,
          file_count: input.auditFileCount ?? 1,
        },
      });
    }
    return { success: true, reportId: savedReportId, revisionId: result.revisionId, version: result.version, replayed: result.replayed };
  });
}

export async function transitionReports(
  organizationId: string,
  reportIds: string[],
  transition: 'approve' | 'remand',
) {
  return withActionResult('transitionReports', async () => {
    const ids = Array.from(new Set(reportIds.filter(Boolean)));
    if (ids.length === 0 || ids.length > 100) throw new ExpectedActionError('VALIDATION_ERROR', '対象件数が不正です');
    await assertOrgPermission(organizationId, 'reports');
    const { userId } = await assertRecordPermission(organizationId, 'approve', { reportIds: ids });

    const supabase = await createSessionClient();
    const { error: updateError } = await supabase.rpc('transition_reports_authorized', {
      p_organization_id: organizationId, p_report_ids: ids, p_transition: transition,
    });
    if (updateError) throw sanitizeRpcError(updateError, 'action.reports.update', [
      { databaseCode: '42501', databaseMessage: 'permission_denied_or_invalid', code: 'FORBIDDEN', message: 'この操作を行う権限がありません' },
      { databaseCode: '22023', databaseMessage: 'invalid_or_inaccessible_reports', code: 'VALIDATION_ERROR', message: '対象の記録の状態またはアクセス権を確認してください' },
    ]);

    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: `report.bulk_${transition}`,
      resourceType: 'report',
      details: { reportIds: ids, count: ids.length },
    });
    return { success: true, updated: ids.length };
  });
}

export async function softDeleteReports(
  organizationId: string,
  reportIds: string[],
  reason: string,
) {
  return withActionResult('softDeleteReports', async () => {
    const uniqueIds = Array.from(new Set(reportIds.filter(Boolean)));
    if (uniqueIds.length === 0 || uniqueIds.length > 100) {
      throw new ExpectedActionError('VALIDATION_ERROR', '削除対象の件数が不正です');
    }
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 2 || normalizedReason.length > 500) {
      throw new ExpectedActionError('VALIDATION_ERROR', '削除理由を2〜500文字で入力してください');
    }

    const { userId } = await assertRecordPermission(organizationId, 'delete', { reportIds: uniqueIds, includeDeleted: true });
    const supabase = await createSessionClient();
    const { data: deletionResult, error: updateError } = await supabase.rpc('soft_delete_reports_authorized', {
      p_organization_id: organizationId, p_report_ids: uniqueIds,
      p_reason: normalizedReason,
    });
    if (updateError) throw sanitizeRpcError(updateError, 'action.reports.update', [
      { databaseCode: '42501', databaseMessage: 'permission_denied_or_invalid', code: 'FORBIDDEN', message: 'この操作を行う権限がありません' },
      { databaseCode: '22023', databaseMessage: 'invalid_or_inaccessible_reports', code: 'VALIDATION_ERROR', message: '対象の記録の状態またはアクセス権を確認してください' },
    ]);
    const result = deletionResult && typeof deletionResult === 'object' && !Array.isArray(deletionResult)
      ? deletionResult as Record<string, unknown>
      : {};
    const retentionUntil = typeof result.retentionUntil === 'string' ? result.retentionUntil : '';
    const legalBasis = typeof result.legalBasis === 'string' ? result.legalBasis : '';
    if (!retentionUntil || !legalBasis) throw new Error('保持方針の適用結果を確認できませんでした');

    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: uniqueIds.length === 1 ? 'report.soft_delete' : 'report.bulk_soft_delete',
      resourceType: 'report',
      resourceId: uniqueIds.length === 1 ? uniqueIds[0] : null,
      reason: normalizedReason,
      details: { reportIds: uniqueIds, count: uniqueIds.length, legalBasis },
    });

    return { success: true, deleted: uniqueIds.length, retentionUntil };
  });
}

export async function restoreReports(organizationId: string, reportIds: string[]) {
  return withActionResult('restoreReports', async () => {
    const uniqueIds = Array.from(new Set(reportIds.filter(Boolean)));
    if (uniqueIds.length === 0 || uniqueIds.length > 100) {
      throw new ExpectedActionError('VALIDATION_ERROR', '復元対象の件数が不正です');
    }
    await assertOrgPermission(organizationId, 'reports');
    const { userId } = await assertRecordPermission(organizationId, 'delete', { reportIds: uniqueIds, includeDeleted: true });

    const supabase = await createSessionClient();
    const { error } = await supabase.rpc('restore_reports_authorized', { p_organization_id: organizationId, p_report_ids: uniqueIds });
    if (error) throw reportRpcError(error, 'action.reports.restore_reports_authorized');

    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: uniqueIds.length === 1 ? 'report.restore' : 'report.bulk_restore',
      resourceType: 'report',
      resourceId: uniqueIds.length === 1 ? uniqueIds[0] : null,
      details: { reportIds: uniqueIds, count: uniqueIds.length },
    });
    return { success: true, restored: uniqueIds.length };
  });
}

async function getAccessibleReport(organizationId: string, reportId: string, action: 'view' | 'edit' = 'view') {
  const { userId } = await assertRecordPermission(organizationId, action, { reportId });
  const supabase = await createSessionClient();
  const { data: report, error } = await supabase
    .from('reports')
    .select('id, client_id, helper_id, status, deleted_at')
    .eq('id', reportId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw sanitizeDbError(error, 'action.reports.access');
  if (!report) throw new ExpectedActionError('NOT_FOUND', '記録にアクセスできません');

  return { userId, report };
}

type ImageUploadPhase = 'storage' | 'metadata' | 'edit_recheck' | 'completion' | 'audit';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasReportImageId(image: { id?: unknown } | null): image is { id: string } {
  return typeof image?.id === 'string' && DB_UUID.test(image.id);
}

export async function uploadReportImage(formData: FormData) {
  return withActionResult('uploadReportImage', async () => {
    const organizationId = String(formData.get('organizationId') || '');
    const reportId = String(formData.get('reportId') || '');
    const file = formData.get('file');
    if (!(file instanceof File)) throw new ExpectedActionError('VALIDATION_ERROR', '画像ファイルがありません');

    const { userId, report } = await getAccessibleReport(organizationId, reportId, 'edit');
    if (report.status === 'approved') throw new ExpectedActionError('FORBIDDEN', '承認済み記録へ画像を追加できません');

    const sessionClient = await createSessionClient();
    const useDedicated = process.env.CARE_REPORT_IMAGE_WRITER_ENABLED === 'true';
    const useRecovery = isReportImageRecoveryEnabled();
    const attemptId = formData.get('imageAttemptId');
    const unknown = () => new ExpectedActionError(
      'UPLOAD_OUTCOME_UNKNOWN',
      useRecovery ? '画像の保存結果を確認できませんでした。同じ画像を再送せず、保存結果を確認してください。'
        : '画像の保存結果を確認できませんでした。再送の前に画像一覧を確認してください。',
    );

    const { data: reservationId, error: reserveError } = useRecovery
      ? await (async () => {
        if (typeof attemptId !== 'string' || !UUID_V4.test(attemptId)) {
          throw new ExpectedActionError('VALIDATION_ERROR', '画面を再読み込みしてやり直してください。');
        }
        try {
          return await sessionClient.rpc('reserve_report_image_machine_attempt',
            { p_organization: organizationId, p_report: reportId, p_attempt: attemptId });
        } catch {
          throw unknown();
        }
      })()
      : useDedicated
        ? await sessionClient.rpc('reserve_report_image_machine', { p_organization: organizationId, p_report: reportId })
        : await sessionClient.rpc('reserve_report_image_upload', { p_report_id: reportId });
    if (reserveError) {
      const safeErrors = [
        { databaseCode: 'P0001', databaseMessage: 'report_image_limit_exceeded', code: 'VALIDATION_ERROR' as const, message: '画像は1記録あたり20件までです' },
        { databaseCode: 'P0001', databaseMessage: 'report_image_rate_limited', code: 'RATE_LIMITED' as const, message: '画像アップロードは1分あたり10件までです' },
        { databaseCode: 'P0001', databaseMessage: 'approved_report_locked', code: 'FORBIDDEN' as const, message: '承認済み記録へ画像を追加できません' },
        { databaseCode: 'P0001', databaseMessage: 'access_denied', code: 'FORBIDDEN' as const, message: '記録にアクセスできません' },
        { databaseCode: 'P0001', databaseMessage: 'previous_report_image_attempt_pending', code: 'VALIDATION_ERROR' as const, message: '前の画像の保存結果が未確定です。再送せず、前に送った画面で結果を確認してください。' },
      ];
      if (useRecovery && !safeErrors.some(rule => rule.databaseCode === reserveError.code && rule.databaseMessage === reserveError.message)) {
        logError('report_image_upload_outcome_unknown', { phase: 'machine_reservation' });
        throw unknown();
      }
      throw sanitizeRpcError(reserveError, 'action.reports.reserve-image-upload', safeErrors);
    }
    if (typeof reservationId !== 'string' || !UUID_V4.test(reservationId)) {
      // A replay or unconfirmed reserve must never fall through to the writer.
      if (useRecovery) throw unknown();
      throw new Error('report_image_reservation_not_confirmed');
    }

    if (useDedicated) {
      try {
        const actor = await getAuthedUser();
        if (actor.id !== userId) throw new Error('report_image_actor_changed');
        const stored = await storeReportImageThroughMachine({
          actor: sessionClient, organizationId, reportId, reservationId,
          actorId: actor.id, actorSessionId: actor.sessionId, file,
        });
        if (stored.kind === 'complete') return { success: true, imageId: stored.imageId };
        if (stored.kind === 'rejected') {
          throw new ExpectedActionError('VALIDATION_ERROR', '画像を保存できませんでした。画像形式と記録の編集権限を確認してください。');
        }
      } catch (error) {
        if (error instanceof ExpectedActionError) throw error;
      }
      // Failure after a possible claim/write never falls back to the old path.
      logError('report_image_upload_outcome_unknown', { phase: 'machine_writer' });
      throw unknown();
    }

    let phase: ImageUploadPhase | null = null;
    try {
      const sanitized = await sanitizeUploadedImage(file);
      // A reservation has one deterministic object address. This ties the
      // legacy write to a reservation for reconciliation, not authorization.
      const storagePath = `${organizationId}/${reportId}/${reservationId}.${sanitized.extension}`;
      const bucket = 'report-images';
      phase = 'storage';
      const { data: stored, error: storageError } = await sessionClient.storage.from(bucket).upload(storagePath, sanitized.bytes, {
        contentType: sanitized.contentType,
        upsert: false,
        cacheControl: '0',
      });
      // storage-js copies the input into path; fullPath is the server's Key.
      // Accept only the documented bucket/path form, not an echoed local path.
      if (storageError !== null || stored?.path !== storagePath || stored.fullPath !== `${bucket}/${storagePath}`) {
        throw new Error('report_image_storage_not_confirmed');
      }

      phase = 'metadata';
      let image: { id: string } | null = null;
      try {
        const { data, error } = await sessionClient
          .from('report_images')
          .insert({ report_id: reportId, storage_path: storagePath })
          .select('id')
          .single();
        if (!error && hasReportImageId(data)) image = data;
      } catch {
        // The insert response can be lost; confirm only the original path below.
      }
      if (!image) {
        try {
          const { data, error } = await sessionClient
            .from('report_images')
            .select('id')
            .eq('report_id', reportId)
            .eq('storage_path', storagePath)
            .maybeSingle();
          if (!error && hasReportImageId(data)) image = data;
        } catch {
          // An unavailable read-back is not proof of either outcome.
        }
        if (!image) throw new Error('report_image_metadata_not_confirmed');
        phase = 'edit_recheck';
        const current = await getAccessibleReport(organizationId, reportId, 'edit');
        if (current.userId !== userId || current.report.status === 'approved') {
          throw new ExpectedActionError('FORBIDDEN', 'この記録への画像追加を確定できません');
        }
      }

      phase = 'completion';
      const { error: finishError } = await sessionClient.rpc('finish_report_image_upload', {
        p_reservation_id: reservationId,
        p_completed: true,
      });
      if (finishError) throw finishError;

      phase = 'audit';
      await recordAuditEvent({
        organizationId,
        actorId: userId,
        action: 'report_image.upload',
        resourceType: 'report',
        resourceId: reportId,
        sessionId: (await getAuthedUser()).sessionId,
        details: { imageId: image.id, originalContentType: file.type, storedContentType: sanitized.contentType, originalSize: file.size, storedSize: sanitized.bytes.length },
      });
      return { success: true, imageId: image.id };
    } catch (error) {
      if (phase === null) throw error;
      // After a possible write, even a provider error is not a confirmed rollback.
      // Log only this fixed phase, not the SDK result, identifiers or file.
      logError('report_image_upload_outcome_unknown', { phase });
      throw new ExpectedActionError('UPLOAD_OUTCOME_UNKNOWN', '画像の保存結果を確認できませんでした。再送の前に画像一覧を確認してください。');
    } finally {
      // Only release a reservation when no Storage write was even attempted.
      // After that point rely on the existing bounded pending-reservation window.
      if (phase === null) {
        try {
          const { error } = await sessionClient.rpc('finish_report_image_upload', {
            p_reservation_id: reservationId,
            p_completed: false,
          });
          if (error) throw error;
        } catch {
          // Do not hide the original validation rejection or log provider data.
          logError('report_image_reservation_cancel_not_confirmed');
        }
      }
    }
  });
}

/** Explicit user-requested verification, never another upload. */
export async function reconcileReportImageUpload(
  organizationId: string, reportId: string, attemptId: string,
): Promise<ActionResult<{ status: ReportImageRecoveryState }>> {
  return withActionResult('reconcileReportImageUpload', async () => {
    if (!isReportImageRecoveryEnabled()) return { status: 'unverified' };
    if (!DB_UUID.test(organizationId) || !DB_UUID.test(reportId) || !UUID_V4.test(attemptId)) {
      throw new ExpectedActionError('VALIDATION_ERROR', '画像の保存結果を確認できません。');
    }
    const { userId, report } = await getAccessibleReport(organizationId, reportId, 'edit');
    if (report.status === 'approved') return { status: 'unverified' };
    const actor = await getAuthedUser();
    if (actor.id !== userId) return { status: 'unverified' };
    return { status: await recoverReportImageThroughMachine({
      actor: await createSessionClient(), organizationId, reportId, attemptId,
      actorId: actor.id, actorSessionId: actor.sessionId,
    }) };
  });
}

/** Recovery summary only: no images, signed URLs or new audit event.
 * Viewing the images still uses the audited getReportImages action. */
export async function getReportImageUploadReviewCount(organizationId: string, reportId: string) {
  return withActionResult('getReportImageUploadReviewCount', async () => {
    const { userId, report } = await getAccessibleReport(organizationId, reportId, 'edit');
    const viewer = await assertRecordPermission(organizationId, 'view', { reportId });
    if (report.status === 'approved' || viewer.userId !== userId) {
      throw new ExpectedActionError('FORBIDDEN', '画像追加の結果をこの画面で確認できません');
    }

    const sessionClient = await createSessionClient();
    const { count, error } = await sessionClient
      .from('report_images')
      .select('id', { count: 'exact', head: true })
      .eq('report_id', reportId);
    if (error || count === null || !Number.isSafeInteger(count) || count < 0) {
      throw new Error('report_image_review_count_not_confirmed');
    }
    return { count };
  });
}

export async function getReportImages(organizationId: string, reportId: string) {
  return withActionResult('getReportImages', async () => {
    const { userId } = await getAccessibleReport(organizationId, reportId, 'view');
    const sessionClient = await createSessionClient();
    const { data: images, error } = await sessionClient
      .from('report_images')
      .select('id, storage_path')
      .eq('report_id', reportId);
    if (error) throw sanitizeDbError(error, 'action.reports');

    const signedImages = await Promise.all((images || []).map(async (image) => {
      const { data, error: signedError } = await sessionClient.storage
        .from('report-images')
        .createSignedUrl(image.storage_path, 300);
      if (signedError) throw sanitizeExternalError(signedError, 'action.reports.sign-image');
      return { id: image.id, url: data.signedUrl };
    }));

    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: 'report_image.view',
      resourceType: 'report',
      resourceId: reportId,
      details: { imageCount: signedImages.length },
    });
    return signedImages;
  });
}

export async function auditReportView(organizationId: string, reportId: string) {
  return withActionResult('auditReportView', async () => {
    const { userId } = await getAccessibleReport(organizationId, reportId, 'view');
    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: 'report.view',
      resourceType: 'report',
      resourceId: reportId,
    });
  });
}

export async function auditReportExport(
  organizationId: string,
  reportIds: string[],
  format: 'csv' | 'pdf',
) {
  return withActionResult('auditReportExport', async () => {
    const ids = Array.from(new Set(reportIds.filter(Boolean)));
    if (ids.length === 0 || ids.length > 1000) throw new ExpectedActionError('VALIDATION_ERROR', '出力対象件数が不正です');
    const { userId } = await assertOrgPermission(organizationId, 'reports');
    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: `report.export_${format}`,
      resourceType: 'report',
      details: { reportIds: ids, count: ids.length, format },
    });
  });
}
