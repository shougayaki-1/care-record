import { z } from 'zod';

const dateOnly = z.iso.date();
const clock = z.iso.time({ precision: -1 });
type ReviewedTimes = { date: string; startAt: string; endAt: string };

/** Match the submitted candidate's history in JST, independent of the reviewer's time zone. */
export function reviewedInterval({ date, startAt, endAt }: ReviewedTimes) {
  if (!dateOnly.safeParse(date).success || !clock.safeParse(startAt).success
    || !clock.safeParse(endAt).success || startAt === endAt) {
    return null;
  }
  const start = new Date(`${date}T${startAt}:00+09:00`);
  const end = new Date(`${date}T${endAt}:00+09:00`);
  if (end < start) end.setUTCDate(end.getUTCDate() + 1);
  return { startAt: start.toISOString(), endAt: end.toISOString() };
}
