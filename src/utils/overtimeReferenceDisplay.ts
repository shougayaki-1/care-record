import type { LaborPremiumType } from './laborPremium';
import { aggregateByTab, type AggregatedData, type PremiumComparison } from './statisticsAggregation';

export type OvertimeReferenceMinutes = {
  daily: { planned: number; actual: number };
  weekly: { planned: number; actual: number };
};

export type OvertimeReferenceView = {
  byStaff: ReadonlyMap<string, ReadonlyMap<string, OvertimeReferenceMinutes>>;
  totals: ReadonlyMap<string, OvertimeReferenceMinutes>;
};

type StatisticsTabDisplay = {
  data: AggregatedData;
  overtimeReference: OvertimeReferenceView | null;
};

const emptyMinutes = (): OvertimeReferenceMinutes => ({
  daily: { planned: 0, actual: 0 },
  weekly: { planned: 0, actual: 0 },
});

function isRegularDualThreshold(type: LaborPremiumType): boolean {
  return type.is_enabled
    && type.builtin_type === 'overtime'
    && type.overtime_daily_threshold_hours != null
    && type.overtime_weekly_threshold_hours != null
    && !(type.variable_working_hours_enabled
      && type.variable_overtime_threshold_hours != null
      && type.variable_overtime_period);
}

/**
 * Use the regular period grouping and independent single-threshold calculations
 * for reference display only. Strip the display-only IDs before returning the
 * original report/CSV data. Daily and weekly reference amounts are never added.
 */
export function aggregateStatisticsForDisplay(input: Parameters<typeof aggregateByTab>[0]): {
  byStaff: StatisticsTabDisplay;
  byClient: StatisticsTabDisplay;
} {
  const regularDualTypes = input.premiumTypes.filter(isRegularDualThreshold);
  if (regularDualTypes.length === 0) {
    const { byStaff, byClient } = aggregateByTab(input);
    return {
      byStaff: { data: byStaff, overtimeReference: null },
      byClient: { data: byClient, overtimeReference: null },
    };
  }

  const reservedIds = new Set(input.premiumTypes.map(type => type.id));
  const referenceIds = new Set<string>();
  const nextReferenceId = () => {
    let id = `overtime-reference-${reservedIds.size}`;
    for (let i = reservedIds.size + 1; reservedIds.has(id); i++) id = `overtime-reference-${i}`;
    reservedIds.add(id);
    referenceIds.add(id);
    return id;
  };

  const references = regularDualTypes.map(type => {
    const dailyId = nextReferenceId();
    const weeklyId = nextReferenceId();
    const fixedType = { ...type, variable_working_hours_enabled: false };
    const referenceTypes: LaborPremiumType[] = [
      { ...fixedType, id: dailyId, overtime_weekly_threshold_hours: null },
      { ...fixedType, id: weeklyId, overtime_daily_threshold_hours: null },
    ];
    return { id: type.id, dailyId, weeklyId, referenceTypes, total: emptyMinutes() };
  });

  const { byStaff, byClient } = aggregateByTab({
    ...input,
    premiumTypes: [...input.premiumTypes, ...references.flatMap(ref => ref.referenceTypes)],
  });
  const byStaffReference = new Map<string, ReadonlyMap<string, OvertimeReferenceMinutes>>();
  const totals = new Map(references.map(({ id, total }) => [id, total]));
  const premiumComparisonPerStaff = Object.fromEntries(
    Object.entries(byStaff.premiumComparisonPerStaff).map(([staff, premiums]) => {
      const amountsByType = new Map<string, OvertimeReferenceMinutes>();
      for (const { id, dailyId, weeklyId, total } of references) {
        const day = premiums[dailyId];
        const week = premiums[weeklyId];
        const amounts = {
          daily: { planned: day.planned, actual: day.actual },
          weekly: { planned: week.planned, actual: week.actual },
        };
        amountsByType.set(id, amounts);
        total.daily.planned += amounts.daily.planned;
        total.daily.actual += amounts.daily.actual;
        total.weekly.planned += amounts.weekly.planned;
        total.weekly.actual += amounts.weekly.actual;
      }
      byStaffReference.set(staff, amountsByType);
      const originalPremiums: PremiumComparison = Object.fromEntries(
        Object.entries(premiums).filter(([id]) => !referenceIds.has(id)),
      );
      return [staff, originalPremiums] as const;
    }),
  );

  return {
    byStaff: {
      data: { ...byStaff, premiumComparisonPerStaff },
      overtimeReference: { byStaff: byStaffReference, totals },
    },
    byClient: { data: byClient, overtimeReference: null },
  };
}
