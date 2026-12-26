'use server';
import type { ActionResult } from '@/types/actionResult';

import { withActionResult } from '@/utils/errors';

import { requireActionResult, sanitizeDbError } from '@/utils/errors';
import { assertOrgPermission, createSessionClient } from '@/utils/supabase/auth';
import { listInternalWorkRecordsForStatistics } from '@/app/actions/internalWork';
import { requireCompleteStatisticsRows } from '@/lib/statistics/requireCompleteStatisticsRows';
import { projectStatisticsReport } from '@/utils/statisticsSource';

export type StatisticsData = Awaited<ReturnType<typeof loadStatisticsData>>;

export async function getStatisticsData(
  organizationId: string,
  startAt: string,
  endAt: string,
): Promise<ActionResult<StatisticsData>> {
  return withActionResult('getStatisticsData', async () => {
    await assertOrgPermission(organizationId, 'reports');
    return loadStatisticsData(organizationId, startAt, endAt);
  });
}

// Keep JSON types (including helper arrays) across all three report paths.
const values = 'report_values(_helpers:data->_helpers,service_time:data->service_time,travel_time:data->travel_time)';

async function loadStatisticsData(organizationId: string, startAt: string, endAt: string) {
  const sessionClient = await createSessionClient();
  const staffIdentityPreviewEnabled = process.env.CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED === 'true';
  const reportStaffFields = staffIdentityPreviewEnabled ? 'id, name' : 'name';

  const [shifts, reports, premiumTypes, internalWorkRecords] = await Promise.all([
    sessionClient
      .from('shifts')
      .select(`
        id, start_at, end_at, status, client_id,
        clients (name),
        shift_staffs (staff_id, staffs(name)),
        report_shifts (is_primary, reports(id, start_at, end_at, status, segment_id, actual_service_type_id, deleted_at, ${values}, actual_service_type:service_types(name), report_actual_staffs(staff:staffs(id,name)))),
        shift_segments (
          id, start_at, end_at, sort_order,
          service_type:service_types(name),
          shift_segment_staffs(staff_id, staff:staffs(name)),
          reports(id, start_at, end_at, status, segment_id, actual_service_type_id, deleted_at, ${values}, actual_service_type:service_types(name), report_actual_staffs(staff:staffs(id,name)))
        )
      `, { count: 'exact' })
      .eq('organization_id', organizationId)
      .neq('status', 'cancelled')
      .is('deleted_at', null)
      .gte('end_at', startAt)
      .lte('start_at', endAt),
    sessionClient
      .from('reports')
      .select(`
        id, start_at, end_at, status, client_id, segment_id, actual_service_type_id,
        clients!inner (id, name, organization_id),
        helper:profiles!reports_helper_id_fkey (name),
        ${values},
        actual_service_type:service_types(name),
        report_actual_staffs(staff:staffs(${reportStaffFields})),
        report_shifts (shift_id)
      `, { count: 'exact' })
      .eq('clients.organization_id', organizationId)
      .is('deleted_at', null)
      .in('status', ['pending', 'approved', 'remanded'])
      .gte('end_at', startAt)
      .lte('start_at', endAt),
    sessionClient
      .from('labor_premium_types')
      .select('*', { count: 'exact' })
      .eq('organization_id', organizationId)
      .eq('is_enabled', true)
      .order('display_order'),
    requireActionResult(listInternalWorkRecordsForStatistics(organizationId, startAt, endAt)),
  ]);

  if (shifts.error) throw sanitizeDbError(shifts.error, 'action.statistics.shifts');
  if (reports.error) throw sanitizeDbError(reports.error, 'action.statistics.reports');
  if (premiumTypes.error) throw sanitizeDbError(premiumTypes.error, 'action.statistics.premiumTypes');

  const reportRows = requireCompleteStatisticsRows(reports.data, reports.count);
  const shiftsWithLinks = requireCompleteStatisticsRows(shifts.data, shifts.count);
  const premiumRows = requireCompleteStatisticsRows(premiumTypes.data, premiumTypes.count);
  return {
    reports: reportRows.map(projectStatisticsReport),
    // Send the same shift graph once. Its root and nested relations drive the
    // planned and variance views without new queries or changed row filters.
    shiftsWithLinks: shiftsWithLinks.map(shift => ({
      ...shift,
      report_shifts: shift.report_shifts.map(link => ({
        ...link,
        reports: link.reports ? projectStatisticsReport(link.reports) : null,
      })),
      shift_segments: shift.shift_segments.map(segment => ({
        ...segment,
        reports: segment.reports.map(projectStatisticsReport),
      })),
    })),
    internalWorkRecords,
    premiumTypes: premiumRows,
    ...(staffIdentityPreviewEnabled && { staffIdentityPreviewEnabled: true as const }),
  };
}
