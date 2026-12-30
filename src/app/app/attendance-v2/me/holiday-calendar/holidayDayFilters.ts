/** Independent flags from the admitted calendar. Never infer one from another. */
export const holidayClassLabels = {
  statutory: '法定休日', scheduled: '所定休日', public: '祝日', office: '事業所休日', premium: '特別割増日',
} as const;
type HolidayClass = keyof typeof holidayClassLabels;

export const primaryFilters = ['all', 'statutory', 'adjusted', 'missing'] as const;
export const extraFilters = ['scheduled', 'public', 'office', 'premium'] as const;
export const holidayFilterLabels = { all: '全日', ...holidayClassLabels, adjusted: '振替・代休', missing: '未確定' } as const;
export type HolidayFilter = keyof typeof holidayFilterLabels;

export type HolidayDisplayDay = Readonly<{
  day: string;
  classes: readonly HolidayClass[] | null;
  adjustment: string | null;
  confirmation: string | null;
}>;

export function holidayClasses(row: Readonly<{
  scheduledHoliday: boolean; publicHoliday: boolean; officeHoliday: boolean; specialPremiumDay: boolean;
}> | null, confirmedStatutory: boolean): readonly HolidayClass[] | null {
  if (!row) return null;
  const flags = {
    statutory: confirmedStatutory, scheduled: row.scheduledHoliday, public: row.publicHoliday,
    office: row.officeHoliday, premium: row.specialPremiumDay,
  } satisfies Record<HolidayClass, boolean>;
  return (Object.keys(flags) as HolidayClass[]).filter(flag => flags[flag]);
}

export function readHolidayFilter(value: unknown): HolidayFilter {
  return typeof value === 'string' && Object.hasOwn(holidayFilterLabels, value) ? value as HolidayFilter : 'all';
}

export function matchesHolidayFilter(day: HolidayDisplayDay, filter: HolidayFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'missing') return day.classes === null;
  if (filter === 'adjusted') return day.adjustment !== null;
  return day.classes?.includes(filter) ?? false;
}
