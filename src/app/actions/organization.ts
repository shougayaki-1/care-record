'use server';
import { z } from 'zod';
import type { ActionResult } from '@/types/actionResult';

import { ExpectedActionError, logExternalError, sanitizeDbError, withActionResult } from '@/utils/errors';

import { createSessionClient, assertOrgRole, assertOrgPermission, assertOwner } from '@/utils/supabase/auth';
import { recordAuditEvent } from '@/utils/supabase/audit';
import { decryptGoogleToken } from '@/utils/googleTokenCrypto';
import { getGoogleOAuthClient } from '@/utils/googleCalendar';
import { google } from '@/lib/googleApis';
import { consumeReauthGrant } from '@/utils/supabase/reauth';

export async function updateOrganizationName(orgId: string, name: string) {
  return withActionResult('updateOrganizationName', async () => {
      const { userId } = await assertOrgPermission(orgId, 'organization');
      const normalized = name.trim();
      if (normalized.length < 1 || normalized.length > 100) throw new ExpectedActionError('VALIDATION_ERROR', '事業所名は1〜100文字で入力してください');
      const sessionClient = await createSessionClient();
      const { error } = await sessionClient.rpc('update_organization_setting', { p_org_id: orgId, p_setting: 'name', p_value: normalized });
      if (error) throw sanitizeDbError(error, 'action.organization', { organizationId: orgId });
      await recordAuditEvent({ organizationId: orgId, actorId: userId, action: 'organization.update', resourceType: 'organization', resourceId: orgId, details: { fields: ['name'] } });
      return { success: true };
  });
}

export async function updateOrganizationDriveFolder(orgId: string, folderId: string | null) {
  return withActionResult('updateOrganizationDriveFolder', async () => {
      const { userId } = await assertOrgPermission(orgId, 'integrations');
      const normalized = folderId?.trim() || null;
      if (normalized && normalized.length > 255) throw new ExpectedActionError('VALIDATION_ERROR', 'フォルダIDが不正です');
      const sessionClient = await createSessionClient();
      const { error } = await sessionClient.rpc('update_organization_setting', { p_org_id: orgId, p_setting: 'drive_folder', p_value: normalized ?? '' });
      if (error) throw sanitizeDbError(error, 'action.organization', { organizationId: orgId });
      await recordAuditEvent({ organizationId: orgId, actorId: userId, action: normalized ? 'integration.drive.connect' : 'integration.drive.disconnect', resourceType: 'organization', resourceId: orgId });
      return { success: true };
  });
}

export async function disconnectGoogleCalendar(orgId: string, reauthToken: string) {
  return withActionResult('disconnectGoogleCalendar', async () => {
      const { userId } = await assertOrgPermission(orgId, 'integrations');
      const reauth = await consumeReauthGrant('external_secret_change', reauthToken);
      if (reauth.userId !== userId) throw new ExpectedActionError('FORBIDDEN', '再認証した利用者が一致しません');
      const sessionClient = await createSessionClient();
      const { data: org, error: readError } = await sessionClient.from('organizations').select('google_refresh_token').eq('id', orgId).single();
      if (readError) throw sanitizeDbError(readError, 'action.organization.disconnect.read', { organizationId: orgId });
      let revoked = false;
      if (org.google_refresh_token) {
          try {
              await getGoogleOAuthClient().revokeToken(decryptGoogleToken(org.google_refresh_token));
              revoked = true;
          } catch (error) {
              logExternalError('google.token-revocation', error, { organizationId: orgId });
          }
      }
      const { error } = await sessionClient.rpc('update_organization_setting', {
          p_org_id: orgId, p_setting: 'calendar_disconnect', p_value: '',
      });
      if (error) throw sanitizeDbError(error, 'action.organization', { organizationId: orgId });
      await recordAuditEvent({ organizationId: orgId, actorId: userId, action: 'integration.calendar.disconnect', resourceType: 'organization', resourceId: orgId, details: { providerRevoked: revoked } });
      return { success: true, providerRevoked: revoked };
  });
}

export async function deleteOrganization(orgId: string, reauthToken: string) {
  return withActionResult('deleteOrganization', async () => {
      // 権限チェック: owner かつ organizationDelete 権限が必要
      const { userId, isOwner } = await assertOrgPermission(orgId, 'organizationDelete');
      if (!isOwner) throw new ExpectedActionError('FORBIDDEN', '事業所の削除はオーナーのみ実行できます');
      const reauth = await consumeReauthGrant('organization_delete', reauthToken);
      if (reauth.userId !== userId) throw new ExpectedActionError('FORBIDDEN', '再認証した利用者が一致しません');

      const sessionClient = await createSessionClient();
      const { error } = await sessionClient.rpc('soft_delete_organization', { p_org_id: orgId });
      if (error) throw sanitizeDbError(error, 'action.organization', { organizationId: orgId });
    
      return { success: true };
  });
}

export async function leaveOrganization(orgId: string) {
  return withActionResult('leaveOrganization', async () => {
      // 脱退対象はRPC内で auth.uid() から解決する。
      const sessionClient = await createSessionClient();
      const { error } = await sessionClient.rpc('leave_organization_atomic', { p_org_id: orgId });
      if (error) throw sanitizeDbError(error, 'action.organization', { organizationId: orgId });

      return { success: true };
  });
}

export async function transferOwner(orgId: string, newOwnerId: string, reauthToken: string) {
  return withActionResult('transferOwner', async () => {
      // 譲渡できるのは現 owner 本人のみ。現 owner はセッションから取得する
      const { userId: currentOwnerId } = await assertOwner(orgId);
      await assertOrgPermission(orgId, 'ownerTransfer');
      const reauth = await consumeReauthGrant('owner_transfer', reauthToken);
      if (reauth.userId !== currentOwnerId) throw new ExpectedActionError('FORBIDDEN', '再認証した利用者が一致しません');

      // 両方の UPDATE を単一トランザクション内で原子的に実行する RPC を使用
      // 分割 UPDATE だと1件目成功・2件目失敗で2オーナー状態になりうるため
      const sessionClient = await createSessionClient();
      const { error } = await sessionClient.rpc('transfer_owner_atomic', {
          p_org_id: orgId,
          p_new_owner_id: newOwnerId,
          p_current_owner_id: currentOwnerId,
      });
      if (error?.message === 'invalid_transfer_target') throw new ExpectedActionError('VALIDATION_ERROR', '譲渡先が不正です');
      if (error?.message === 'target_not_member') throw new ExpectedActionError('VALIDATION_ERROR', '譲渡先がこの事業所のメンバーではありません');
      if (error) throw sanitizeDbError(error, 'action.organization', { organizationId: orgId });

      return { success: true };
  });
}

export type AuditLogFilters = {
    from?: string | null; // ISO日時。これ以降
    to?: string | null;   // ISO日時。これ以前
    actionType?: string | null; // 前方一致（例: 'report.' で記録系のみ）
    outcome?: 'success' | 'failure' | null;
    limit?: number;
    offset?: number;
};

function applyAuditFilters<T extends { gte: (c: string, v: string) => T; lte: (c: string, v: string) => T; like: (c: string, v: string) => T; eq: (c: string, v: string) => T }>(
    query: T,
    filters: AuditLogFilters,
): T {
    let q = query;
    if (filters.from) q = q.gte('created_at', filters.from);
    if (filters.to) q = q.lte('created_at', filters.to);
    if (filters.actionType) q = q.like('action_type', `${filters.actionType}%`);
    if (filters.outcome) q = q.eq('outcome', filters.outcome);
    return q;
}

export async function getAuditLogs(orgId: string, filters: AuditLogFilters = {}) {
    return withActionResult('getAuditLogs', async () => {
    await assertOrgPermission(orgId, 'auditLogs');
    const limit = Math.min(Math.max(filters.limit ?? 100, 1), 200);
    const offset = Math.max(filters.offset ?? 0, 0);
    // SQLで profiles への FK を貼ったので結合可能になります
    const sessionClient = await createSessionClient();
    let query = sessionClient
        .from('audit_events')
        .select('*, profiles:actor_id(name)')
        .eq('organization_id', orgId);
    query = applyAuditFilters(query as never, filters) as never;
    const { data, error } = await query
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

    if (error) throw sanitizeDbError(error, 'action.organization', { organizationId: orgId });
    return data;
    });
}

/** 監査ログをCSV化して返す。監査エビデンス出力自体も監査記録する。 */
export async function exportAuditLogsCsv(orgId: string, filters: AuditLogFilters = {}): Promise<ActionResult<{ filename: string; csv: string }>> {
  return withActionResult('exportAuditLogsCsv', async () => {
      const { userId } = await assertOrgPermission(orgId, 'auditLogs');
      const EXPORT_CAP = 10000;
      const sessionClient = await createSessionClient();
      let query = sessionClient
          .from('audit_events')
          .select('created_at, action_type, resource_type, resource_id, outcome, actor_id, ip_hash, profiles:actor_id(name)')
          .eq('organization_id', orgId);
      query = applyAuditFilters(query as never, filters) as never;
      const { data, error } = await query
          .order('created_at', { ascending: false })
          .limit(EXPORT_CAP);
      if (error) throw sanitizeDbError(error, 'action.organization', { organizationId: orgId });

      const rows = (data ?? []) as Array<Record<string, unknown> & { profiles?: { name?: string } | null }>;
      const header = ['日時', '操作者', '操作内容', '対象種別', '対象ID', '結果', 'IPハッシュ'];
      const escape = (v: unknown) => {
          const s = v == null ? '' : String(v);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = rows.map((r) => [
          r.created_at, r.profiles?.name ?? '', r.action_type, r.resource_type, r.resource_id ?? '', r.outcome, r.ip_hash ?? '',
      ].map(escape).join(','));
      const csv = '﻿' + [header.join(','), ...lines].join('\r\n'); // BOM付きでExcel互換

      await recordAuditEvent({
          organizationId: orgId,
          actorId: userId,
          action: 'audit.export',
          resourceType: 'audit',
          details: { count: rows.length, filters },
      });

      return { filename: `audit_${orgId}_${new Date().toISOString().slice(0, 10)}.csv`, csv };
  });
}

export async function addAuditLog(params: { orgId: string, action: string, target?: string, details?: Record<string, unknown> }) {
  return withActionResult('addAuditLog', async () => {
      // actor はセッションから取得し、当該事業所のメンバーであることを検証（ログ偽造防止）
      const { userId } = await assertOrgRole(params.orgId);
      await recordAuditEvent({
          organizationId: params.orgId,
          actorId: userId,
          action: params.action,
          resourceType: 'legacy',
          resourceId: params.target,
          details: params.details,
      });
  });
}

const cloudLogSeverity = z.enum([
    'DEFAULT', 'DEBUG', 'INFO', 'NOTICE', 'WARNING', 'ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY',
]);
const cloudLogTimestamp = z.iso.datetime({ offset: true }).refine((value) => Number.isFinite(Date.parse(value)));
const cloudLogFiltersSchema = z.strictObject({
    from: cloudLogTimestamp.nullish(),
    to: cloudLogTimestamp.nullish(),
    severity: cloudLogSeverity.nullish(),
    limit: z.number().int().min(1).max(200).optional(),
}).refine(({ from, to }) => !from || !to || Date.parse(from) <= Date.parse(to));

export type CloudLogFilters = z.input<typeof cloudLogFiltersSchema>;

export type CloudLogEntry = {
    timestamp: string;
    severity: z.infer<typeof cloudLogSeverity>;
};

export async function listCloudLogEntries(orgId: string, filters: CloudLogFilters = {}): Promise<ActionResult<CloudLogEntry[]>> {
    return withActionResult('listCloudLogEntries', async () => {
        const scope = z.uuid().safeParse(orgId);
        if (!scope.success) throw new ExpectedActionError('VALIDATION_ERROR', '事業所の指定が不正です');
        const organizationId = scope.data.toLowerCase();
        await assertOrgPermission(organizationId, 'auditLogs');
        const parsed = cloudLogFiltersSchema.safeParse(filters);
        if (!parsed.success) throw new ExpectedActionError('VALIDATION_ERROR', 'ログの絞り込み条件を確認してください');
        const { from, to, severity, limit = 100 } = parsed.data;

        const projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
        if (!projectId) throw new ExpectedActionError('NOT_CONFIGURED', 'クラウドログの取得先が設定されていません');

        // Both the query and the response projection must stay scoped to this authorized tenant.
        const filterParts = [`labels.organization_id="${organizationId}"`];
        if (from) filterParts.push(`timestamp >= "${from}"`);
        if (to) filterParts.push(`timestamp <= "${to}"`);
        if (severity) filterParts.push(`severity >= ${severity}`);

        let entries;
        try {
            const auth = await google.auth.getClient({ scopes: ['https://www.googleapis.com/auth/cloud-platform.read-only'] });
            const logging = google.logging({ version: 'v2', auth });
            const res = await logging.entries.list({
                fields: 'entries(timestamp,severity,labels)',
                requestBody: {
                    resourceNames: [`projects/${projectId}`],
                    filter: filterParts.join(' AND '),
                    orderBy: 'timestamp desc',
                    pageSize: limit,
                },
            });
            entries = res.data.entries;
            if (entries != null && !Array.isArray(entries)) throw new Error();
        } catch {
            // External errors can contain request/response material. Do not pass them to the action logger.
            throw new Error('Cloud log metadata request failed');
        }

        const visible: CloudLogEntry[] = [];
        for (const entry of entries ?? []) {
            if (visible.length >= limit) break;
            if (entry?.labels?.organization_id !== organizationId) continue;
            const timestamp = cloudLogTimestamp.safeParse(entry.timestamp);
            const entrySeverity = cloudLogSeverity.safeParse(entry.severity ?? 'DEFAULT');
            if (timestamp.success && entrySeverity.success) {
                // Never return the labels, free text, structured payloads or log name.
                visible.push({ timestamp: timestamp.data, severity: entrySeverity.data });
            }
        }
        return visible;
    });
}
