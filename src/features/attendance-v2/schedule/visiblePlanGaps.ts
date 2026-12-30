import type { OwnScheduleDay } from './projectOwnVisibleScheduleDays';

type Span = OwnScheduleDay['segments'][number];
export type VisiblePlanGap = Readonly<{ previousEnd: string; nextStart: string; microseconds: number }>;

// The reader supplies fixed-width UTC instants with six fractional digits. Compute
// a small relative difference, not epoch microseconds (unsafe for far-future dates).
function differenceMicros(start: string, end: string) {
  const wholeSecond = (value: string) => Date.parse(value.slice(0, 19) + 'Z') / 1000;
  const fraction = (value: string) => Number(value.slice(20, 26));
  return (wholeSecond(end) - wholeSecond(start)) * 1_000_000 + fraction(end) - fraction(start);
}

/**
 * Only the admitted current segments are passed here, in order from the existing
 * month projection. A gap is not a denial of work, a break, or statutory rest.
 * Attach each gap to the JST day on which the later visible interval starts.
 */
export function gapsBeforePlansOnDay(currentDays: readonly OwnScheduleDay[], selectedDay: string): VisiblePlanGap[] {
  const result: VisiblePlanGap[] = [];
  let coveredUntil: Span['endAt'] | undefined;
  for (const day of currentDays) {
    if (day.dateJst > selectedDay) break;
    for (const segment of day.segments) {
      if (coveredUntil && coveredUntil < segment.startAt && day.dateJst === selectedDay) {
        result.push({ previousEnd: coveredUntil, nextStart: segment.startAt,
          microseconds: differenceMicros(coveredUntil, segment.startAt) });
      }
      // Overlaps, duplicates, fully included spans and touching intervals describe
      // contiguous coverage; none starts a new gap. Do not shorten a night shift.
      if (!coveredUntil || coveredUntil < segment.endAt) coveredUntil = segment.endAt;
    }
  }
  return result;
}

export function formatPlanGap(microseconds: number) {
  const seconds = Math.floor(microseconds / 1_000_000);
  const fraction = String(microseconds % 1_000_000).padStart(6, '0').replace(/0+$/u, '');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const tail = seconds % 60;
  return (hours ? hours + '時間' : '') + (minutes ? minutes + '分' : '')
    + (tail || fraction || (!hours && !minutes) ? tail + (fraction ? '.' + fraction : '') + '秒' : '');
}
