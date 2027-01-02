'use server';
import { z } from 'zod';
import type { ActionResult } from '@/types/actionResult';

import { requireActionResult, withActionResult, sanitizeDbError, ExpectedActionError } from '@/utils/errors';
import { assertOrgRole, assertOrgPermission, createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { internalRows, type InternalReview } from '@/features/attendance/work/contract';
import { monthRange } from '@/features/attendance/work/format';
import { asJsonRecord } from '@/types/json';
import type { InternalWorkAction, RecordScope } from '@/utils/permissions';
import { normalizePermissions } from '@/utils/permissions';
import type { InternalWorkRecordForAggregation } from '@/utils/statisticsAggregation';
import { requireCompleteStatisticsRows } from '@/lib/statistics/requireCompleteStatisticsRows';

export type InternalWorkStatus = 'pending' | 'approved' | 'remanded';

export type InternalWorkRecord = {
  id: string;
  organization_id: string;
  staff_id: string;
  recorded_by?: string;
  review?: InternalReview;
  title: string;
  work_type: string;
  start_at: string;
  end_at: string;
  work_hours: number;
  status: InternalWorkStatus;
  note: string | null;
  staffs: { name: string } | null;
};

export type InternalWorkStaffOption = {
  id: string;
  name: string;
};

export type SaveInternalWorkInput = {
  idempotencyKey: string;
  organizationId: string;
  staffId?: string | null;
  title: string;
  workType: string;
  startAt: string;
  endAt: string;
  workHours: number;
  note?: string;
};

async function getInternalWorkPermission(
  organizationId: string,
  userId: string,
  action: InternalWorkAction,
): Promise<{ scope: 'all' | 'assigned' | 'none'; ownStaffId: string | null; owner: boolean }> {
  const sessionClient = await createSessionClient();
  const { data: member, error } = await sessionClient
    .from('organization_members')
    .select('role')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw sanitizeDbError(error, 'action.internalWork.membership');
  if (!member) throw new ExpectedActionError('FORBIDDEN', 'この事業所へのアクセス権がありません');
  if (member.role === 'owner') {
    return { scope: 'all', ownStaffId: await getOptionalMyStaffId(organizationId, userId), owner: true };
  }

  const { data: roleLinks, error: roleError } = await sessionClient
    .from('organization_member_roles')
    .select('organization_roles(permissions)')
    .eq('organization_id', organizationId)
    .eq('user_id', userId);
  if (roleError) throw sanitizeDbError(roleError, 'action.internalWork');

  type RoleLinkRow = { organization_roles: { permissions?: unknown } | Array<{ permissions?: unknown }> | null };
  const scopes = ((roleLinks ?? []) as RoleLinkRow[])
    .map((row) => (Array.isArray(row.organization_roles) ? row.organization_roles[0]?.permissions : row.organization_roles?.permissions))
    .map((permissions) => normalizePermissions(permissions as Parameters<typeof normalizePermissions>[0]).internalWork[action]);

  const scope = scopes.includes('all') ? 'all' : scopes.includes('assigned') ? 'assigned' : 'none';
  return { scope, ownStaffId: await getOptionalMyStaffId(organizationId, userId), owner: false };
}

async function getOptionalMyStaffId(organizationId: string, userId: string): Promise<string | null> {
  const sessionClient = await createSessionClient();
  const { data, error } = await sessionClient
    .from('staffs')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw sanitizeDbError(error, 'action.internalWork');
  return data?.id ?? null;
}

async function assertStaffInOrg(organizationId: string, staffId: string): Promise<void> {
  const sessionClient = await createSessionClient();
  const { data, error } = await sessionClient
    .from('staffs')
    .select('id')
    .eq('id', staffId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw sanitizeDbError(error, 'action.internalWork');
  if (!data) throw new ExpectedActionError('NOT_FOUND', '対象スタッフが見つかりません');
}

export async function saveInternalWork(input: SaveInternalWorkInput) {
  return withActionResult('saveInternalWork', async () => {
    const { userId } = await assertOrgRole(input.organizationId);
    const permission = await getInternalWorkPermission(input.organizationId, userId, 'create');
    if (permission.scope === 'none') throw new ExpectedActionError('FORBIDDEN', '内勤を記録する権限がありません');

    const requestedStaffId = input.staffId || permission.ownStaffId;
    if (!requestedStaffId) throw new ExpectedActionError('STAFF_NOT_LINKED', 'ログイン中のアカウントに紐づくスタッフが見つかりません');
    if (permission.scope !== 'all' && requestedStaffId !== permission.ownStaffId) {
      throw new ExpectedActionError('FORBIDDEN', '他のスタッフの内勤を記録する権限がありません');
    }
    await assertStaffInOrg(input.organizationId, requestedStaffId);

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.idempotencyKey)) {
      throw new ExpectedActionError('VALIDATION_ERROR', '冪等性キーが不正です');
    }

    const title = input.title.trim();
    const workType = input.workType.trim() || 'meeting';
    const startAt = new Date(input.startAt);
    const endAt = new Date(input.endAt);
    const workHours = Number(input.workHours);

    if (!title || title.length > 100) throw new ExpectedActionError('VALIDATION_ERROR', '件名を1〜100文字で入力してください');
    if (!Number.isFinite(startAt.getTime()) || !Number.isFinite(endAt.getTime()) || endAt <= startAt) {
      throw new ExpectedActionError('VALIDATION_ERROR', '開始・終了日時が不正です');
    }
    if (!Number.isFinite(workHours) || workHours <= 0 || workHours > 24) {
      throw new ExpectedActionError('VALIDATION_ERROR', '内勤時間を0より大きく24以下で入力してください');
    }

    const sessionClient = await createSessionClient();
    const { data, error } = await sessionClient.rpc('save_internal_work_idempotent', {
      p_organization_id: input.organizationId,
      p_staff_id: requestedStaffId,
      p_idempotency_key: input.idempotencyKey,
      p_title: title,
      p_work_type: workType,
      p_start_at: startAt.toISOString(),
      p_end_at: endAt.toISOString(),
      p_work_hours: workHours,
      p_note: input.note?.trim() || '',
    });
    if (error?.code === 'CR409') {
      throw new ExpectedActionError('VALIDATION_ERROR', '同じ保存キーで入力内容が変更されています。入力を変更して保存し直してください。');
    }
    if (error) throw sanitizeDbError({ code: error.code }, 'action.internalWork');
    const result = data && asJsonRecord(data);
    if (!result || typeof result.id !== 'string') {
      throw sanitizeDbError({ code: 'invalid_save_result' }, 'action.internalWork');
    }
    // This is a display coordinate, not an external read grant. Derive it
    // from the same authenticated, organization-scoped staff lookup used
    // by this save. Owners' own records use their own consent; proxy
    // records require the independent owner consent. The receipt RPC
    // rechecks live account, employment and purpose on every read.
    const receiptScope: 'own' | 'admin' | null = requestedStaffId === permission.ownStaffId
      ? 'own' : permission.owner && permission.ownStaffId ? 'admin' : null;
    return { success: true, id: result.id, receiptScope };
  });
}

export async function listInternalWorkRecords(
  organizationId: string,
  startAt: string,
  endAt: string,
  staffId?: string | null,
): Promise<ActionResult<InternalWorkRecord[]>> {
  return withActionResult('listInternalWorkRecords', async () => {
    const user = await getAuthedUser();
    await assertOrgRole(organizationId);
    const permission = await getInternalWorkPermission(organizationId, user.id, 'view');
    if (permission.scope === 'none') throw new ExpectedActionError('FORBIDDEN', '内勤実績を閲覧する権限がありません');

    const targetStaffId = permission.scope === 'all' ? (staffId || null) : permission.ownStaffId;
    if (permission.scope !== 'all' && !targetStaffId) return [];
    if (targetStaffId) await assertStaffInOrg(organizationId, targetStaffId);

    const sessionClient = await createSessionClient();
    let query = sessionClient
      .from('internal_work_records')
      .select('id, organization_id, staff_id, title, work_type, start_at, end_at, work_hours, status, note, staffs(name)')
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .gte('end_at', startAt)
      .lte('start_at', endAt);

    if (targetStaffId) query = query.eq('staff_id', targetStaffId);

    const { data, error } = await query.order('start_at', { ascending: false }).order('id');

    if (error) throw sanitizeDbError(error, 'action.internalWork');
    return (data ?? []) as unknown as InternalWorkRecord[];
  });
}

export type ProxyReturn = Pick<InternalReview, 'id' | 'staffId' | 'name' | 'pin' | 'startAt' | 'endAt' | 'hours'> & {
  reason: string | null;
};

// Creating for other staff does not grant access to their source history.
// The author-only RPC checks current employment, attribution and create
// permission again. Do not expose earlier decisions or the source text.
export async function getInternalWorkProxyReturns(organizationId: string, month: string): Promise<ActionResult<ProxyReturn[]>> {
  return withActionResult('getInternalWorkProxyReturns', async () => {
    const { userId } = await assertOrgRole(organizationId);
    const create = await getInternalWorkPermission(organizationId, userId, 'create');
    if (create.scope !== 'all') throw new ExpectedActionError('FORBIDDEN', '代理で記録した内勤を訂正する権限がありません');
    if (!z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/).safeParse(month).success || month === '9999-12') {
      throw new ExpectedActionError('VALIDATION_ERROR', '対象月を確認してください。');
    }
    const { start, end } = monthRange(month);
    const session = await createSessionClient();
    const { data, error } = await session.rpc('read_attendance_internal', {
      p_org: organizationId, p_start: start, p_end: end, p_author_only: true,
    });
    if (error) throw sanitizeDbError(error, 'internalWork.returns');
    return internalRows.parse(data)
      .filter(row => row.status === 'remanded' && row.resubmit && !row.review && row.staffId !== create.ownStaffId)
      .map(({ id, staffId, name, pin, startAt, endAt, hours, history }) => ({
        id, staffId, name, pin, startAt, endAt, hours,
        reason: history[0]?.verb === 'remand' ? history[0].reason : null,
      }));
  });
}

export async function getInternalWorkPageData(
  organizationId: string,
  startAt: string,
  endAt: string,
  staffId?: string | null,
  source?: { id: string; own: boolean },
): Promise<ActionResult<{ viewScope: RecordScope; records: InternalWorkRecord[]; staffOptions: InternalWorkStaffOption[] }>> {
  return withActionResult('getInternalWorkPageData', async () => {
    const user = await getAuthedUser();
    await assertOrgRole(organizationId);

    const [view, create] = await Promise.all([
      getInternalWorkPermission(organizationId, user.id, 'view'),
      getInternalWorkPermission(organizationId, user.id, 'create'),
    ]);
    if (view.scope === 'none' && create.scope === 'none') {
      throw new ExpectedActionError('FORBIDDEN', '内勤実績を閲覧する権限がありません');
    }

    // A source link narrows this same authorized read. A personal link
    // stays personal even for an actor with access to the entire office.
    if (source !== undefined && !z.strictObject({ id: z.uuid(), own: z.boolean() }).safeParse(source).success) {
      throw new ExpectedActionError('VALIDATION_ERROR', '内勤原本の指定を確認してください。');
    }
    const own = view.scope === 'assigned' || source?.own;
    const targetStaffId = own ? view.ownStaffId : (staffId || null);
    const [records, staffOptions] = await Promise.all([
      (async (): Promise<InternalWorkRecord[]> => {
        // Recording can be granted independently of access to any source history.
        if (view.scope === 'none' || (own && !targetStaffId)) return [];
        if (source && staffId && staffId !== targetStaffId) return [];
        if (targetStaffId) await assertStaffInOrg(organizationId, targetStaffId);

        const sessionClient = await createSessionClient();
        let query = sessionClient
          .from('internal_work_records')
          .select('id, organization_id, staff_id, title, work_type, start_at, end_at, work_hours, status, note, staffs(name)')
          .eq('organization_id', organizationId)
          .is('deleted_at', null)
          .gte('end_at', startAt)
          .lte('start_at', endAt);

        if (targetStaffId) query = query.eq('staff_id', targetStaffId);
        if (source) query = query.eq('id', source.id);

        const { data, error } = await query.order('start_at', { ascending: false }).order('id');

        if (error) throw sanitizeDbError(error, 'action.internalWork');
        return (data ?? []) as unknown as InternalWorkRecord[];
      })(),
      (async (): Promise<InternalWorkStaffOption[]> => {
        if (source || create.scope === 'none') return [];

        const sessionClient = await createSessionClient();
        let query = sessionClient
          .from('staffs')
          .select('id, name')
          .eq('organization_id', organizationId)
          .is('deleted_at', null)
          .is('archived_at', null);
        if (create.scope !== 'all') {
          if (!create.ownStaffId) return [];
          query = query.eq('id', create.ownStaffId);
        }

        const { data, error } = await query
          .order('sort_order', { ascending: true, nullsFirst: false })
          .order('name', { ascending: true });
        if (error) throw sanitizeDbError(error, 'action.internalWork');
        return (data ?? []) as InternalWorkStaffOption[];
      })(),
    ]);

    if (records.length) {
      // Keep the existing source-view authorization separate from approval.
      // Derive a half-open JST range from this reader's inclusive timestamps.
      const jstDay = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
      const sessionClient = await createSessionClient();
      const {data, error} = await sessionClient.rpc('read_attendance_internal', {
        p_org: organizationId, p_start: jstDay(Date.parse(startAt)), p_end: jstDay(Date.parse(endAt) + 86_400_000),
        ...(targetStaffId ? {p_staff: targetStaffId} : {}),
      });
      if (error) throw sanitizeDbError(error, 'internalWork.review');
      const reviews = new Map(internalRows.parse(data).map(row => [row.id, row]));
      for (const record of records) {
        const review = reviews.get(record.id);
        if (review && review.status === record.status && review.staffId === record.staff_id
          && Date.parse(review.startAt) === Date.parse(record.start_at) && Date.parse(review.endAt) === Date.parse(record.end_at)
          && review.hours === Number(record.work_hours)) record.review = review;
      }
    }
    return { viewScope: view.scope, records, staffOptions };
  });
}

export async function listMyInternalWorkRecords(
  organizationId: string,
  startAt: string,
  endAt: string,
): Promise<ActionResult<InternalWorkRecord[]>> {
  return withActionResult('listMyInternalWorkRecords', async () => {
    return requireActionResult(listInternalWorkRecords(organizationId, startAt, endAt));
  });
}

export async function listInternalWorkStaffOptions(organizationId: string): Promise<ActionResult<InternalWorkStaffOption[]>> {
  return withActionResult('listInternalWorkStaffOptions', async () => {
    const user = await getAuthedUser();
    await assertOrgRole(organizationId);
    const permission = await getInternalWorkPermission(organizationId, user.id, 'create');
    if (permission.scope === 'none') return [];

    const sessionClient = await createSessionClient();
    let query = sessionClient
      .from('staffs')
      .select('id, name')
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .is('archived_at', null);
    if (permission.scope !== 'all') {
      if (!permission.ownStaffId) return [];
      query = query.eq('id', permission.ownStaffId);
    }

    const { data, error } = await query
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('name', { ascending: true });
    if (error) throw sanitizeDbError(error, 'action.internalWork');
    return (data ?? []) as InternalWorkStaffOption[];
  });
}

export async function listInternalWorkRecordsForStatistics(
  organizationId: string,
  startAt: string,
  endAt: string,
): Promise<ActionResult<InternalWorkRecordForAggregation[]>> {
  return withActionResult('listInternalWorkRecordsForStatistics', async () => {
    await assertOrgPermission(organizationId, 'reports');

    const sessionClient = await createSessionClient();
    const { data, count, error } = await sessionClient
      .from('internal_work_records')
      // The statistics view has no use for free-text notes or editor metadata.
      .select('id, staff_id, title, start_at, end_at, work_hours, status, staffs(name)', { count: 'exact' })
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .gte('end_at', startAt)
      .lte('start_at', endAt)
      .order('start_at', { ascending: true });

    if (error) throw sanitizeDbError(error, 'action.internalWork');
    return requireCompleteStatisticsRows(data, count);
  });
}

/** Own history stays own even when the user can view all internal work. */
export async function getMyInternalWorkHistory(organizationId: string, options: { startAt?: string; endAt?: string } = {}): Promise<ActionResult<InternalWorkRecord[]>> {
  return withActionResult('getMyInternalWorkHistory', async () => {
    const user = await getAuthedUser();
    await assertOrgRole(organizationId);
    const permission = await getInternalWorkPermission(organizationId, user.id, 'view');
    if (permission.scope === 'none' || !permission.ownStaffId) return [];
    const session = await createSessionClient();
    let query = session.from('internal_work_records')
      .select('id, organization_id, staff_id, recorded_by, title, work_type, start_at, end_at, work_hours, status, note, staffs(name)')
      .eq('organization_id', organizationId).eq('staff_id', permission.ownStaffId)
      .is('deleted_at', null).order('start_at', { ascending: false }).order('id').limit(100);
    if (options.startAt) query = query.gte('start_at', options.startAt);
    if (options.endAt) query = query.lt('start_at', options.endAt);
    const { data, error } = await query;
    if (error) throw sanitizeDbError(error, 'action.internalWork');
    return (data ?? []) as unknown as InternalWorkRecord[];
  });
}
