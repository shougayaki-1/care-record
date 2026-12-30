// Test and Storybook fixture only; the view consumes a result and never executes the calculator.
import { aggregatePremiumMinutes, type LaborPremiumType } from '@/utils/laborPremium';
import { compareSyntheticDutyBoundaries } from '../../../../scripts/testing/overtime-duty-boundary-comparison';

const at = (text: string) => Date.parse(`${text}+09:00`) / 1000;
const span = (from: string, to: string) => ({ startSecond: at(from), endSecond: at(to) });
const start = '2028-12-31T20:00:00';
const options = {
  window: span('2028-12-25T00:00:00', '2029-01-08T00:00:00'),
  weekStartsOn: 1,
  dailyLimitSeconds: 8 * 3600,
  weeklyLimitSeconds: 40 * 3600,
  nightWindow: { startHour: 22, endHour: 5 },
} as const;

export function syntheticComparisonFixture(kind: 'crossing' | 'empty' | 'held') {
  const comparisonParts = [
    ...[25, 26, 27, 28, 29].map(day => {
      const from = `2028-12-${day}T09:00:00`;
      return {
        dutyId: `synthetic-${day}`, kind: 'work' as const, dutyStartSecond: at(from),
        ...span(from, `2028-12-${day}T${day === 29 ? '15' : '17'}:00:00`),
      };
    }),
    { dutyId: 'synthetic-crossing', dutyStartSecond: at(start), kind: 'work' as const,
      ...span(start, '2029-01-01T01:00:00') },
    { dutyId: 'synthetic-crossing', dutyStartSecond: at(start), kind: 'confirmed-break' as const,
      ...span('2029-01-01T01:00:00', '2029-01-01T02:00:00') },
    { dutyId: 'synthetic-crossing', dutyStartSecond: at(start), kind: 'work' as const,
      ...span('2029-01-01T02:00:00', '2029-01-01T07:00:00') },
  ];
  return compareSyntheticDutyBoundaries({
    ...options,
    coverage: kind === 'held' ? 'incomplete' : 'complete',
    parts: kind === 'empty' ? [] : comparisonParts,
  });
}

// Ordinary split-day and week-boundary examples use the same synthetic work
// slots for the V1 total and V2 comparison. Neither calculator's logic changes.
export function syntheticV1V2Fixture(kind: 'T02' | 'T03' | 'T15' | 'T16' | 'zero') {
  const monday = '2026-12-14';
  const date = (offset: number, hour: number) => at(`${monday}T00:00:00`) + (offset * 24 + hour) * 3600;
  const work = (day: number, from: number, to: number) => ({
    dutyId: `example-${day}`, dutyStartSecond: date(day, from), kind: 'work' as const,
    startSecond: date(day, from), endSecond: date(day, to),
  });
  const fullDay = (day: number, finish = 18) => [
    work(day, 9, 12),
    { ...work(day, 12, 13), dutyStartSecond: date(day, 9), kind: 'confirmed-break' as const },
    { ...work(day, 13, finish), dutyStartSecond: date(day, 9) },
  ];
  const parts = kind === 'T02' ? [work(0, 9, 19)] : kind === 'T03' ? [
    work(0, 9, 14), { ...work(0, 15, 20), dutyId: 'example-second-shift' },
  ] : kind === 'T15' ? [
    ...fullDay(0, 20), ...fullDay(1), ...fullDay(2), ...fullDay(3), ...fullDay(4), work(5, 9, 11),
  ] : kind === 'T16' ? [
    ...fullDay(0), ...fullDay(1), ...fullDay(2), ...fullDay(3), work(4, 9, 11), ...fullDay(5, 20),
  ] : [];
  const result = compareSyntheticDutyBoundaries({
    ...options, weekStartsOn: 0, window: { startSecond: date(-1, 0), endSecond: date(6, 0) }, coverage: 'complete', parts,
  });
  const syntheticType: LaborPremiumType = {
    id: 'synthetic-overtime', name: '架空時間外', is_enabled: true, rate: 0.25,
    calc_method: 'additive', builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
    overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: 40,
  };
  const sameWorkSlots = parts.filter(part => part.kind === 'work').map(({ startSecond, endSecond }) => ({
    start_at: new Date(startSecond * 1000).toISOString(), end_at: new Date(endSecond * 1000).toISOString(),
  }));
  const syntheticLegacyTotalMinutes = aggregatePremiumMinutes([syntheticType], sameWorkSlots)[syntheticType.id];
  return { result, syntheticLegacyTotalMinutes };
}
