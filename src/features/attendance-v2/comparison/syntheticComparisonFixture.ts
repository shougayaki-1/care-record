// Test and Storybook fixture only; the view consumes a result and never executes the calculator.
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
