'use server';

import { ExpectedActionError, sanitizeDbError, withActionResult } from '@/utils/errors';
import { logError, serializeError } from '@/utils/log';
import { recordAuditEvent } from '@/utils/supabase/audit';
import { assertShiftPermission, createSessionClient } from '@/utils/supabase/auth';
import { getRetentionPolicy, retentionDeadline } from '@/utils/supabase/retentionPolicy';
import { asJson, asNullableRpcArg } from '@/types/json';

import { normalizePatternSegments } from './helpers';
import type { ShiftPatternPayload } from './types';

export async function getShiftPatterns(organizationId: string) {
  return withActionResult('getShiftPatterns', async () => {
      await assertShiftPermission(organizationId, 'view', { requireAllScope: true });
      const supabase = await createSessionClient();
      const { data, error } = await supabase.from('shift_patterns').select(`
          id,
          client_id,
          title,
          start_time,
          end_time,
          rrule,
          clients (id, name),
          shift_pattern_staffs (staff_id, staffs (name)),
          shift_pattern_segments (
              id,
              service_type_id,
              start_time,
              end_time,
              sort_order,
              service_type:service_types (id, name),
              shift_pattern_segment_staffs (
                  staff_id,
                  staff_role_id,
                  staff:staffs (id, name),
                  staff_role:staff_roles (id, name, is_unpaid)
              )
          )
      `).eq('organization_id', organizationId).is('deleted_at', null).order('start_time', { ascending: true });
      if (error) throw sanitizeDbError(error, 'action.shift-patterns');
      return data ?? [];
  });
}

export async function createShiftPattern(payload: ShiftPatternPayload) {
  return withActionResult('createShiftPattern', async () => {
      const actor = await assertShiftPermission(payload.organizationId, 'create', { clientId: payload.clientId, requireAllScope: true });
      const supabase = await createSessionClient();
      const segments = normalizePatternSegments(payload);
      const { data: patternId, error } = await supabase.rpc('save_shift_pattern_atomic', {
          p_pattern_id: asNullableRpcArg<string>(null),
          p_org_id: payload.organizationId,
          p_payload: asJson({ client_id: payload.clientId, title: payload.title, start_time: payload.startTime,
              end_time: payload.endTime, rrule: payload.rrule, segments, auto_assign: Boolean(payload.autoAssign) }),
      });
      if (error) throw sanitizeDbError(error, 'action.shift-patterns.create');
      if (!patternId) throw new Error('save_shift_pattern_atomic returned no pattern');

      await recordAuditEvent({ organizationId: payload.organizationId, actorId: actor.userId, action: 'shift_pattern.create', resourceType: 'shift_pattern', resourceId: patternId });
      return { success: true };
  });
}

export async function updateShiftPattern(patternId: string, payload: ShiftPatternPayload) {
  return withActionResult('updateShiftPattern', async () => {
      const supabase = await createSessionClient();
      const { data: existing, error: readError } = await supabase.from('shift_patterns').select('organization_id').eq('id', patternId).maybeSingle();
      if (readError) throw sanitizeDbError(readError, 'action.shift-patterns.read');
      if (!existing?.organization_id) throw new ExpectedActionError('NOT_FOUND', 'シフトひな形が見つかりません');
      const actor = await assertShiftPermission(existing.organization_id, 'edit', { patternId, clientId: payload.clientId, requireAllScope: true });
      try {
          const segments = normalizePatternSegments(payload);
          const { error } = await supabase.rpc('save_shift_pattern_atomic', {
              p_pattern_id: patternId,
              p_org_id: existing.organization_id,
              p_payload: { client_id: payload.clientId, title: payload.title, start_time: payload.startTime,
                  end_time: payload.endTime, rrule: payload.rrule, segments, auto_assign: false },
          });
          if (error) throw sanitizeDbError(error, 'action.shift-patterns');
          await recordAuditEvent({ organizationId: actor.organizationId, actorId: actor.userId, action: 'shift_pattern.update', resourceType: 'shift_pattern', resourceId: patternId });
          return { success: true };
      } catch (error) {
          logError('Update Shift Pattern Error', { organizationId: actor.organizationId, error: serializeError(error) });
          throw error;
      }
  });
}

export async function deleteShiftPattern(patternId: string) {
  return withActionResult('deleteShiftPattern', async () => {
      const supabase = await createSessionClient();
      const { data: existing, error: readError } = await supabase.from('shift_patterns').select('organization_id').eq('id', patternId).maybeSingle();
      if (readError) throw sanitizeDbError(readError, 'action.shift-patterns.read');
      if (!existing?.organization_id) throw new ExpectedActionError('NOT_FOUND', 'シフトひな形が見つかりません');
      const actor = await assertShiftPermission(existing.organization_id, 'delete', { patternId });
      const policy = await getRetentionPolicy(actor.organizationId, 'shift');
      const { error } = await supabase.from('shift_patterns').update({ deleted_at: new Date().toISOString(),
          deleted_by: actor.userId, retention_until: retentionDeadline(policy.years) }).eq('id', patternId).is('deleted_at', null);
      if (error) throw sanitizeDbError(error, 'action.shift-patterns');
      await recordAuditEvent({ organizationId: actor.organizationId, actorId: actor.userId, action: 'shift_pattern.soft_delete',
          resourceType: 'shift_pattern', resourceId: patternId, reason: '管理者による削除', details: { legalBasis: policy.legalBasis } });
      return { success: true };
  });
}
