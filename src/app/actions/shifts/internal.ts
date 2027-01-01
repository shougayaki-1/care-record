import 'server-only';

import { ExpectedActionError, sanitizeDbError } from '@/utils/errors';
import { logError, serializeError } from '@/utils/log';
import { recordAuditEvent } from '@/utils/supabase/audit';
import { assertShiftPermission, createSessionClient } from '@/utils/supabase/auth';
import { getRetentionPolicy, retentionDeadline } from '@/utils/supabase/retentionPolicy';
import { computeOccurrenceSegmentDateTimes } from '@/utils/shiftRecurrence';
import { asJson, asNullableRpcArg } from '@/types/json';

import { shiftWriteError } from './writeError';
import { trySyncSilently } from './googleSyncInternal';
import type { ShiftPayload, ShiftUpdateData } from './types';

export type PatternSegmentRow = {
  id: string;
  pattern_id: string;
  service_type_id: string | null;
  start_time: string;
  end_time: string;
  sort_order: number;
  shift_pattern_segment_staffs?: Array<{
    staff_id: string;
    staff_role_id: string | null;
  }>;
};

export async function assertShiftsAccessible(shiftIds: string[]): Promise<void> {
  if (!shiftIds || shiftIds.length === 0) return;
  const supabase = await createSessionClient();
  const { data, error } = await supabase
    .from('shifts')
    .select('id, organization_id')
    .in('id', shiftIds);
  if (error) throw sanitizeDbError(error, 'assertShiftsAccessible');
  if ((data?.length || 0) !== shiftIds.length) throw new ExpectedActionError('NOT_FOUND', '対象シフトが見つかりません');

  const orgIds = Array.from(new Set((data || []).map((shift) => shift.organization_id)));
  for (const orgId of orgIds) {
    const ids = (data || [])
      .filter((shift) => shift.organization_id === orgId)
      .map((shift) => shift.id);
    await assertShiftPermission(orgId, 'delete', { shiftIds: ids });
  }
}

export async function softDeleteShiftIds(
  organizationId: string,
  shiftIds: string[],
  reason: string,
) {
  if (shiftIds.length === 0) return 0;
  const actor = await assertShiftPermission(organizationId, 'delete', { shiftIds });
  const policy = await getRetentionPolicy(organizationId, 'shift');
  const supabase = await createSessionClient();
  const { data, error } = await supabase.rpc('soft_delete_shifts_atomic', {
    p_org_id: organizationId, p_shift_ids: shiftIds, p_reason: reason,
    p_retention_until: retentionDeadline(policy.years), p_sync_status: 'pending_delete',
  });
  if (error) throw sanitizeDbError(error, 'softDeleteShiftIds');
  if (data !== shiftIds.length) throw new ExpectedActionError('VALIDATION_ERROR', '対象シフトを削除できませんでした。再読み込みしてお試しください。');
  await recordAuditEvent({
    organizationId,
    actorId: actor.userId,
    action: 'shift.bulk_soft_delete',
    resourceType: 'shift',
    reason,
    details: { shiftIds, count: shiftIds.length, legalBasis: policy.legalBasis },
  });
  return data;
}

export async function upsertAssignmentsForStaffs(
  organizationId: string,
  clientId: string,
  staffIds: string[],
) {
  const supabase = await createSessionClient();
  const { error } = await supabase.rpc('upsert_shift_assignments_atomic', {
    p_org_id: organizationId, p_client_id: clientId, p_staff_ids: staffIds,
  });
  if (error) throw error;
}

export async function createShiftWithSegmentsAtomic(payload: ShiftPayload) {
  try {
    const supabase = await createSessionClient();
    const { data, error } = await supabase.rpc('create_shift_with_segments_atomic', {
      p_org_id: payload.organizationId,
      p_payload: asJson({
        client_id: payload.clientId,
        title: payload.title,
        start_at: payload.startAt,
        end_at: payload.endAt,
        status: payload.status ?? 'published',
        pattern_id: payload.patternId ?? null,
        is_modified: payload.isModified ?? false,
        segments: payload.segments ?? [],
      }),
    });
    if (error) throw shiftWriteError(error, 'createShiftWithSegmentsAtomic');
    if (!data) throw new Error('シフトの作成に失敗しました');
    return { success: true, shiftId: data };
  } catch (error) {
    if (!(error instanceof ExpectedActionError)) {
      logError('createShiftWithSegmentsAtomic failed', { organizationId: payload.organizationId, error: serializeError(error) });
    }
    throw error;
  }
}

// 認可チェックを伴わない内部実装（呼び出し元で必ず先に検証すること）
export async function updateShiftInternal(
  shiftId: string,
  payload: Partial<ShiftPayload>,
  awaitSync: boolean | 'skip' = true,
) {
  try {
    const supabase = await createSessionClient();
    const updateData: ShiftUpdateData = {};
    if (payload.clientId !== undefined) updateData.client_id = payload.clientId;
    if (payload.title !== undefined) updateData.title = payload.title;
    if (payload.startAt !== undefined) updateData.start_at = payload.startAt;
    if (payload.endAt !== undefined) updateData.end_at = payload.endAt;
    if (payload.status !== undefined) updateData.status = payload.status;
    if (payload.cancelReason !== undefined) updateData.cancel_reason = payload.cancelReason;
    updateData.is_modified = payload.isModified ?? true;

    let targetOrgId: string | undefined;
    if (Object.keys(updateData).length > 0) {
      updateData.updated_at = new Date().toISOString();
      updateData.google_sync_status = 'pending_upsert';
      updateData.google_sync_error = null;
      updateData.google_synced_at = null;
      if (payload.segments !== undefined) {
        if (!payload.organizationId) throw new ExpectedActionError('VALIDATION_ERROR', 'シフトの事業所を指定してください');
        const { data, error } = await supabase.rpc('update_shift_with_segments_atomic', {
          p_org_id: payload.organizationId, p_shift_id: shiftId,
          p_update: asJson(updateData), p_segments: asJson(payload.segments),
        });
        if (error) throw shiftWriteError(error, 'updateShiftInternal');
        if (!data?.[0]) throw new ExpectedActionError('VALIDATION_ERROR', 'シフトを更新できませんでした。再読み込みしてお試しください。');
        targetOrgId = data[0].organization_id;
      } else {
        let query = supabase.from('shifts').update(updateData).eq('id', shiftId).is('deleted_at', null);
        if (payload.organizationId) query = query.eq('organization_id', payload.organizationId);
        const { data, error } = await query.select('id, organization_id').maybeSingle();
        if (error) throw shiftWriteError(error, 'updateShiftInternal');
        if (!data) throw new ExpectedActionError('VALIDATION_ERROR', 'シフトを更新できませんでした。再読み込みしてお試しください。');
        targetOrgId = data.organization_id;
      }
    }

    if (targetOrgId) {
      if (awaitSync === 'skip') {
        // Intentionally skip calendar sync for bulk generation.
      } else if (awaitSync) {
        await trySyncSilently(targetOrgId, shiftId, 'sync');
      } else {
        void trySyncSilently(targetOrgId, shiftId, 'sync');
      }
    }
    return { success: true };
  } catch (error) {
    if (!(error instanceof ExpectedActionError)) {
      logError('updateShiftInternal failed', { organizationId: payload.organizationId, error: serializeError(error) });
    }
    throw error;
  }
}

export async function saveGeneratedShiftAtomic(
  shiftId: string | null,
  payload: ShiftPayload,
  patternSegments: PatternSegmentRow[] | null | undefined,
  occurrence: { year: number; month: number; day: number; parentStartTime: string; parentEndTime: string },
  fallbackStaffIds: string[],
) {
  const sourceSegments = patternSegments && patternSegments.length > 0
    ? patternSegments
    : [{ id: '', pattern_id: '', service_type_id: null, start_time: occurrence.parentStartTime,
        end_time: occurrence.parentEndTime, sort_order: 0,
        shift_pattern_segment_staffs: fallbackStaffIds.map((staffId) => ({ staff_id: staffId, staff_role_id: null })) }];
  const segments = sourceSegments.map((segment, index) => {
    const { startAt, endAt } = computeOccurrenceSegmentDateTimes(
      occurrence.year, occurrence.month, occurrence.day, occurrence.parentStartTime,
      occurrence.parentEndTime, segment.start_time, segment.end_time,
    );
    return { source_pattern_segment_id: segment.id || null, service_type_id: segment.service_type_id,
      start_at: startAt, end_at: endAt, sort_order: index,
      staffs: (segment.shift_pattern_segment_staffs ?? []).map((staff) => ({ staff_id: staff.staff_id, staff_role_id: staff.staff_role_id })) };
  });
  const supabase = await createSessionClient();
  const { data, error } = await supabase.rpc('save_generated_shift_atomic', {
    p_shift_id: asNullableRpcArg<string>(shiftId), p_org_id: payload.organizationId,
    p_payload: asJson({ client_id: payload.clientId, title: payload.title, start_at: payload.startAt,
      end_at: payload.endAt, status: payload.status ?? 'published', pattern_id: payload.patternId ?? null,
      is_modified: payload.isModified ?? false, segments }),
  });
  if (error) throw shiftWriteError(error, 'saveGeneratedShiftAtomic');
  return { success: true, shiftId: data as string };
}
