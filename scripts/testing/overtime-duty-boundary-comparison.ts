// Legacy fixture entry point: preserve its no-holiday DTO and hold reasons.
import { compareDutyBoundaries, type DutyPart } from '../../src/features/attendance-v2/comparison-service/kernels/compareDutyBoundaries';

export type SyntheticDutyPart = DutyPart;
type SyntheticInput = Omit<Parameters<typeof compareDutyBoundaries>[0], 'classifyHolidayOnJstDay'>;

export function compareSyntheticDutyBoundaries(input: SyntheticInput) {
  // The fixture intentionally has no claimed calendar. Never accept a classifier
  // passed dynamically to this secondary fixture entry point.
  const result = compareDutyBoundaries({ ...input, classifyHolidayOnJstDay: undefined });
  if (result.status === 'incomplete') {
    return { status: result.status, reason: result.reason === 'holiday-calendar' ? 'calendar' as const : result.reason };
  }
  const { status, dutyParts, startedWeek, calendarWeek, months } = result;
  return { status, dutyParts, startedWeek, calendarWeek, months };
}
