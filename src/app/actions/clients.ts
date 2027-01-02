'use server';
import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_TEMPLATE } from '@/constants/formTemplates';
import type { ActionResult } from '@/types/actionResult';

import { ExpectedActionError, sanitizeDbError, withActionResult } from '@/utils/errors';
import { asJson } from '@/types/json';

import { recordAuditEvent } from '@/utils/supabase/audit';
import { assertOrgPermission, createSessionClient } from '@/utils/supabase/auth';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.generated';

async function assertClientOrg(supabase: SupabaseClient<Database>, clientId: string, organizationId: string) {
  const { data, error } = await supabase
    .from('clients')
    .select('id, archived_at, deleted_at')
    .eq('id', clientId)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) throw sanitizeDbError(error, 'action.clients.target');
  if (!data || data.deleted_at) throw new ExpectedActionError('NOT_FOUND', '利用者が見つかりません');
  return data;
}

function normalizeName(name: string) {
  const normalized = name.trim();
  if (normalized.length < 1 || normalized.length > 100) {
    throw new ExpectedActionError('VALIDATION_ERROR', '利用者名は1〜100文字で入力してください');
  }
  return normalized;
}

export async function createClient(organizationId: string, name: string) {
  return withActionResult('createClient', async () => {
    const { userId } = await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    const { data, error } = await supabase
      .from('clients')
      .insert({ organization_id: organizationId, name: normalizeName(name) })
      .select('id, name, created_at, archived_at')
      .single();
    if (error || !data) throw sanitizeDbError(error ?? new Error('利用者を作成できませんでした'), 'action.clients.create');
    await recordAuditEvent({ organizationId, actorId: userId, action: 'client.create', resourceType: 'client', resourceId: data.id });
    return data;
  });
}

export async function updateClientName(organizationId: string, clientId: string, name: string) {
  return withActionResult('updateClientName', async () => {
    const { userId } = await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    await assertClientOrg(supabase, clientId, organizationId);
    const normalized = normalizeName(name);
    const { error } = await supabase.from('clients').update({ name: normalized }).eq('id', clientId).eq('organization_id', organizationId);
    if (error) throw sanitizeDbError(error, 'action.clients');
    await recordAuditEvent({ organizationId, actorId: userId, action: 'client.rename', resourceType: 'client', resourceId: clientId });
    return { success: true, name: normalized };
  });
}

export async function setClientArchived(organizationId: string, clientId: string, archived: boolean) {
  return withActionResult('setClientArchived', async () => {
    const { userId } = await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    await assertClientOrg(supabase, clientId, organizationId);
    const { error } = await supabase.from('clients').update({ archived_at: archived ? new Date().toISOString() : null }).eq('id', clientId).eq('organization_id', organizationId);
    if (error) throw sanitizeDbError(error, 'action.clients');
    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: archived ? 'client.archive' : 'client.restore',
      resourceType: 'client',
      resourceId: clientId,
    });
    return { success: true };
  });
}

export async function softDeleteClient(organizationId: string, clientId: string, reason: string) {
  return withActionResult('softDeleteClient', async () => {
    const { userId } = await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    const client = await assertClientOrg(supabase, clientId, organizationId);
    if (!client.archived_at) throw new ExpectedActionError('VALIDATION_ERROR', '完全削除の前に利用者をアーカイブしてください');
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 2 || normalizedReason.length > 500) throw new ExpectedActionError('VALIDATION_ERROR', '削除理由を2〜500文字で入力してください');
    const { data: org } = await supabase.from('organizations').select('retention_years').eq('id', organizationId).single();
    const deletedAt = new Date();
    const retentionUntil = new Date(deletedAt);
    retentionUntil.setUTCFullYear(retentionUntil.getUTCFullYear() + (org?.retention_years || 5));
    const { error } = await supabase.from('clients').update({
      deleted_at: deletedAt.toISOString(),
      deleted_by: userId,
      deletion_reason: normalizedReason,
      retention_until: retentionUntil.toISOString(),
    }).eq('id', clientId).eq('organization_id', organizationId).is('deleted_at', null);
    if (error) throw sanitizeDbError(error, 'action.clients');
    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: 'client.soft_delete',
      resourceType: 'client',
      resourceId: clientId,
      details: { reason: normalizedReason, retentionUntil: retentionUntil.toISOString() },
    });
    return { success: true, retentionUntil: retentionUntil.toISOString() };
  });
}

export async function saveClientForm(organizationId: string, clientId: string, schema: unknown[]) {
  return withActionResult('saveClientForm', async () => {
    const { userId } = await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    await assertClientOrg(supabase, clientId, organizationId);
    if (!Array.isArray(schema) || schema.length > 200 || JSON.stringify(schema).length > 1_000_000) {
      throw new ExpectedActionError('VALIDATION_ERROR', 'フォーム設定が不正、または大きすぎます');
    }
    const ids = schema.map((item) => typeof item === 'object' && item !== null && 'id' in item ? String(item.id) : '');
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) throw new ExpectedActionError('VALIDATION_ERROR', 'フォーム項目IDが不正または重複しています');

    const { error } = await supabase.rpc('upsert_client_form_authorized', {
      p_organization_id: organizationId,
      p_client_id: clientId,
      p_schema: asJson(schema),
    });
    if (error) throw sanitizeDbError(error, 'action.clients');
    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: 'client.form_update',
      resourceType: 'client',
      resourceId: clientId,
      details: { itemCount: schema.length },
    });
    return { success: true };
  });
}

// Only the ordinary authenticated Web settings screen can append selected
// candidates. The database compares the latest schema under the existing lock.
export async function appendClientFormCandidate(organizationId: string, clientId: string, expected: unknown[] | null, additions: unknown[]) {
  return withActionResult('appendClientFormCandidate', async () => {
    const { userId } = await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    await assertClientOrg(supabase, clientId, organizationId);
    if ((expected!==null&&(!Array.isArray(expected)||expected.length>200))||!Array.isArray(additions) || additions.length < 1 || additions.length > 100 || JSON.stringify(additions).length > 1_000_000) {
      throw new ExpectedActionError('VALIDATION_ERROR', '設問候補が不正です');
    }
    const { data, error } = await supabase.rpc('append_client_form_candidate_authorized', {
      p_org: organizationId, p_client: clientId, p_expected: asJson(expected), p_append: asJson(additions),
    });
    if (error?.code === 'CR409') throw new ExpectedActionError('VERSION_CONFLICT', 'フォームが変更されました。再読込して差分を確認してください。');
    if (error?.code === '22023' && error.message === 'form_tag_conflict') throw new ExpectedActionError('VALIDATION_ERROR', '既存の帳票タグと重複します。設問候補を確認してください。');
    if (error || !Array.isArray(data)) throw sanitizeDbError(error ?? new Error('保存結果を確認できませんでした'), 'action.clients.form_candidate');
    await recordAuditEvent({ organizationId, actorId: userId, action: 'client.form_update', resourceType: 'client', resourceId: clientId,
      details: { itemCount: data.length, source: 'document_candidate' } });
    // Read back the same specific client, never assume the last edited form.
    // A later edit or lost read is not evidence that our save did not occur.
    const { data: persisted, error: readError } = await supabase.from('form_templates').select('client_id, schema, updated_at').eq('client_id', clientId).maybeSingle();
    const intended:unknown=JSON.parse(JSON.stringify([...(expected??DEFAULT_TEMPLATE),...additions]));
    if(readError || persisted?.client_id!==clientId || !isDeepStrictEqual(data,intended) || !isDeepStrictEqual(persisted.schema,data)
      || typeof persisted.updated_at!=='string' || !Number.isFinite(Date.parse(persisted.updated_at))) {
      throw new ExpectedActionError('VERSION_CONFLICT', '保存後の状態を確認できません。再送せず、この利用者の最新フォームを確認してください。');
    }
    return {clientId, schema:data, addedCount:additions.length, updatedAt:persisted.updated_at};
  });
}

export async function saveClientAssignments(
  organizationId: string,
  clientId: string,
  staffIds: string[],
  costsByStaffId: Record<string, number> = {},
) {
  return withActionResult('saveClientAssignments', async () => {
    const { userId } = await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    await assertClientOrg(supabase, clientId, organizationId);
    if (staffIds.length > 200) throw new ExpectedActionError('VALIDATION_ERROR', '担当者数が多すぎます');
    const uniqueStaffIds = Array.from(new Set(staffIds.filter(Boolean)));
    const costs: Record<string, number> = {};
    for (const staffId of uniqueStaffIds) {
      if (!(staffId in costsByStaffId)) continue;
      const cost = costsByStaffId[staffId];
      if (!Number.isInteger(cost) || cost < 0 || cost > 100000) throw new ExpectedActionError('VALIDATION_ERROR', '通常の交通費は0〜100000円の整数で入力してください');
      costs[staffId] = cost;
    }
    const { error } = await supabase.rpc('replace_client_assignments_with_costs_authorized', {
      p_organization_id: organizationId,
      p_client_id: clientId,
      p_staff_ids: uniqueStaffIds,
      p_costs: costs,
    });
    if (error) throw sanitizeDbError(error, 'action.clients');
    await recordAuditEvent({
      organizationId,
      actorId: userId,
      action: 'client.assignments_update',
      resourceType: 'client',
      resourceId: clientId,
      details: { assignmentCount: uniqueStaffIds.length },
    });
    return { success: true };
  });
}

export async function updateClientGoogleLink(
  organizationId: string,
  clientId: string,
  values: { folderId?: string | null; templateId?: string | null },
) {
  return withActionResult('updateClientGoogleLink', async () => {
    const { userId } = await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    await assertClientOrg(supabase, clientId, organizationId);
    const update: { google_folder_id?: string | null; google_template_id?: string | null } = {};
    if ('folderId' in values) update.google_folder_id = values.folderId?.trim() || null;
    if ('templateId' in values) update.google_template_id = values.templateId?.trim() || null;
    if (Object.keys(update).length === 0) throw new ExpectedActionError('VALIDATION_ERROR', '更新内容がありません');
    const { error } = await supabase.from('clients').update(update).eq('id', clientId).eq('organization_id', organizationId);
    if (error) throw sanitizeDbError(error, 'action.clients');
    await recordAuditEvent({ organizationId, actorId: userId, action: 'client.google_link_update', resourceType: 'client', resourceId: clientId });
    return { success: true };
  });
}

export type AssignmentPermissionHint = {
  staffId: string;
  userId: string | null;
  canCreateAllRecords: boolean;
  roleNames: string[];
};

export async function getClientAssignmentPermissionHints(
  organizationId: string,
  clientId: string,
): Promise<ActionResult<AssignmentPermissionHint[]>> {
  return withActionResult('getClientAssignmentPermissionHints', async () => {
    await assertOrgPermission(organizationId, 'clients');
    const supabase = await createSessionClient();
    await assertClientOrg(supabase, clientId, organizationId);
    const { data, error } = await supabase.rpc('get_client_assignment_permission_hints_authorized', {
      p_organization_id: organizationId,
      p_client_id: clientId,
    });
    if (error) throw sanitizeDbError(error, 'action.clients');
    return ((data ?? []) as Array<{ staff_id: string; user_id: string | null; can_create_all_records: boolean; role_names: string[] }>).map((row) => ({
      staffId: row.staff_id,
      userId: row.user_id,
      canCreateAllRecords: row.can_create_all_records,
      roleNames: row.role_names ?? [],
    }));
  });
}
