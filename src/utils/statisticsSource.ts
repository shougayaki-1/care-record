import type { StatisticsData } from '@/app/actions/statistics';
import type { Json } from '@/types/database.generated';
import type {
  InternalWorkRecordForAggregation,
  ReportForUnplannedVariance,
  ReportValuesData,
  ShiftDataForAggregation,
  ShiftWithLinksForVariance,
} from './statisticsAggregation';
import type { LaborPremiumType } from './laborPremium';

export type StatisticsSourceData = {
  staffIdentityPreviewEnabled: boolean;
  rawShifts: ShiftDataForAggregation[];
  rawReports: ReportForUnplannedVariance[];
  premiumTypes: LaborPremiumType[];
  rawShiftsWithLinks: ShiftWithLinksForVariance[];
  internalWorkRecords: InternalWorkRecordForAggregation[];
};

export const initialStatisticsSourceData: StatisticsSourceData = {
  staffIdentityPreviewEnabled: false,
  rawShifts: [], rawReports: [], premiumTypes: [], rawShiftsWithLinks: [], internalWorkRecords: [],
};

// Read only fields consumed by aggregation; preserve legacy helper coercion.
export function toReportValues(data: Json): ReportValuesData {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return {
    _helpers: Array.isArray(data._helpers) ? data._helpers.map(String).filter(Boolean) : undefined,
    service_time: typeof data.service_time === 'string' || typeof data.service_time === 'number' ? data.service_time : undefined,
    travel_time: typeof data.travel_time === 'string' || typeof data.travel_time === 'number' ? data.travel_time : undefined,
  };
}

type StatisticsReportValuesRelation = { data: Json } | Array<{ data: Json }> | null;

function pickReportValues(data: Json): Json {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const { _helpers, service_time, travel_time } = data;
  return {
    ...(_helpers !== undefined && { _helpers }),
    ...(service_time !== undefined && { service_time }),
    ...(travel_time !== undefined && { travel_time }),
  };
}

type SelectedValues = { _helpers: Json; service_time: Json; travel_time: Json };
function wrapValues(row: SelectedValues | { data: Json }) {
  return { data: pickReportValues('data' in row ? row.data : row) };
}

// Restore the existing action shape for projected rows and legacy fixtures.
export function projectStatisticsReport<T extends { report_values: StatisticsReportValuesRelation | SelectedValues | SelectedValues[] }>(
  report: T,
): Omit<T, 'report_values'> & { report_values: StatisticsReportValuesRelation } {
  const values = report.report_values;
  return {
    ...report,
    report_values: values === null ? null : Array.isArray(values)
      ? values.map(wrapValues)
      : wrapValues(values),
  };
}

export function normalizeStatisticsValues(values: StatisticsReportValuesRelation) {
  // The current one-to-one relation returns an object; accept legacy arrays too.
  const rows = values == null ? [] : Array.isArray(values) ? values : [values];
  return rows.map(value => ({ data: toReportValues(value.data) }));
}

type ReportSource = Pick<StatisticsData['reports'][number], 'start_at' | 'end_at' | 'status' | 'report_values'>;
function toReport<T extends ReportSource>(report: T) {
  // SQL range filters exclude undated reports; nested draft relations may be undated.
  return { ...report, start_at: report.start_at ?? '', end_at: report.end_at ?? '', status: report.status ?? '',
    report_values: normalizeStatisticsValues(report.report_values) };
}

function toPremiumType(type: StatisticsData['premiumTypes'][number]): LaborPremiumType {
  const { calc_method, builtin_type, variable_overtime_period } = type;
  if ((calc_method !== 'additive' && calc_method !== 'multiplicative')
    || (builtin_type !== null && builtin_type !== 'night' && builtin_type !== 'overtime' && builtin_type !== 'custom')
    || (variable_overtime_period !== null && variable_overtime_period !== 'week' && variable_overtime_period !== 'month')) {
    throw new Error('割増設定の形式を確認してください。');
  }
  return { ...type, calc_method, builtin_type, variable_overtime_period };
}

export function toStatisticsSource(data: StatisticsData): StatisticsSourceData {
  const staffIdentityPreviewEnabled = data.staffIdentityPreviewEnabled === true;
  return {
    staffIdentityPreviewEnabled,
    rawShifts: data.shiftsWithLinks.map(({ id, start_at, end_at, status, client_id, clients, shift_staffs, shift_segments }) => ({
      id, start_at, end_at, status: status ?? '', client_id, clients, shift_staffs,
      ...(staffIdentityPreviewEnabled && Array.isArray(shift_segments) && {
        // The existing scoped shift query already returns the segment links.
        // Do not copy nested reports into the planned staff aggregation input.
        shift_segments: shift_segments.map(({ id, start_at, end_at, shift_segment_staffs }) => ({
          id, start_at, end_at, shift_segment_staffs,
        })),
      }),
    })),
    rawReports: data.reports.map(toReport),
    internalWorkRecords: data.internalWorkRecords,
    premiumTypes: data.premiumTypes.map(toPremiumType),
    rawShiftsWithLinks: data.shiftsWithLinks.map(shift => ({ ...shift,
      report_shifts: shift.report_shifts.map(link => ({ ...link, reports: link.reports ? toReport(link.reports) : null })),
      shift_segments: shift.shift_segments.map(segment => ({ ...segment, reports: segment.reports.map(toReport) })),
    })),
  };
}
