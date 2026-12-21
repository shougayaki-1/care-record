import { describe, it, expect } from 'vitest';
import { aggregatePremiumMinutes, getNightMinutes, getOvertimeMinutes, type LaborPremiumType } from './laborPremium';

describe('getNightMinutes', () => {
  it('counts minutes in 22:00-01:00 (crosses midnight)', () => {
    expect(getNightMinutes(new Date('2026-01-01T22:00:00+09:00'), new Date('2026-01-02T01:00:00+09:00'), 22, 5)).toBe(180);
  });
  it('counts no minutes for daytime shift', () => {
    expect(getNightMinutes(new Date('2026-01-01T09:00:00+09:00'), new Date('2026-01-01T17:00:00+09:00'), 22, 5)).toBe(0);
  });
});

describe('getOvertimeMinutes', () => {
  it('returns 0 when within daily threshold', () => {
    const slots = [{ start: new Date('2026-01-01T09:00:00+09:00'), end: new Date('2026-01-01T16:00:00+09:00') }];
    expect(getOvertimeMinutes(slots, 8, null)).toBe(0);
  });
  it('returns excess above daily threshold', () => {
    const slots = [{ start: new Date('2026-01-01T08:00:00+09:00'), end: new Date('2026-01-01T18:00:00+09:00') }];
    expect(getOvertimeMinutes(slots, 8, null)).toBe(120);
  });
  it('uses variable working hours threshold when enabled', () => {
    const daySlots = [{ start: new Date('2026-01-03T09:00:00+09:00'), end: new Date('2026-01-03T17:00:00+09:00') }];
    const weekSlots = [
      { start: new Date('2026-01-01T09:00:00+09:00'), end: new Date('2026-01-01T19:00:00+09:00') },
      { start: new Date('2026-01-02T09:00:00+09:00'), end: new Date('2026-01-02T19:00:00+09:00') },
      ...daySlots,
    ];
    expect(getOvertimeMinutes(daySlots, 8, 40, weekSlots, {
      variableWorkingHoursEnabled: true,
      variablePeriod: 'week',
      variableThresholdHours: 24,
    })).toBe(240);
  });
});

describe('aggregatePremiumMinutes', () => {
  const types: LaborPremiumType[] = [
    {
      id: 'night',
      name: '深夜',
      is_enabled: true,
      rate: 25,
      calc_method: 'additive',
      builtin_type: 'night',
      night_start_hour: 22,
      night_end_hour: 5,
      overtime_daily_threshold_hours: null,
      overtime_weekly_threshold_hours: null,
    },
    {
      id: 'overtime',
      name: '時間外',
      is_enabled: true,
      rate: 25,
      calc_method: 'additive',
      builtin_type: 'overtime',
      night_start_hour: null,
      night_end_hour: null,
      overtime_daily_threshold_hours: 8,
      overtime_weekly_threshold_hours: null,
    },
  ];

  it('can compare planned and actual premium minutes', () => {
    const planned = aggregatePremiumMinutes(types, [
      { start_at: '2026-01-01T09:00:00+09:00', end_at: '2026-01-01T17:00:00+09:00' },
      { start_at: '2026-01-01T22:00:00+09:00', end_at: '2026-01-02T00:00:00+09:00' },
    ]);
    const actual = aggregatePremiumMinutes(types, [
      { start_at: '2026-01-01T09:00:00+09:00', end_at: '2026-01-01T19:00:00+09:00' },
      { start_at: '2026-01-01T22:00:00+09:00', end_at: '2026-01-02T01:00:00+09:00' },
    ]);

    expect(planned.night).toBe(120);
    expect(actual.night).toBe(180);
    expect(actual.night - planned.night).toBe(60);
    expect(actual.overtime).toBeGreaterThan(planned.overtime);
  });

  const slot = (date: string, start: string, end: string) => ({
    start_at: `${date}T${start.length === 5 ? `${start}:00` : start}+09:00`,
    end_at: `${date}T${end.length === 5 ? `${end}:00` : end}+09:00`,
  });
  const overtime = types[1];

  it('uses Japan midnight, Monday and month start for absolute timestamps', () => {
    // A UTC Sunday afternoon can already be Monday and June in Japan.
    const shifts = [
      { start_at: '2026-05-31T10:00:00Z', end_at: '2026-05-31T15:00:00Z' },
      { start_at: '2026-05-31T15:00:00Z', end_at: '2026-05-31T20:00:00Z' },
    ];
    const weekly = { ...overtime, overtime_daily_threshold_hours: null, overtime_weekly_threshold_hours: 8 };
    const monthly = {
      ...overtime, variable_working_hours_enabled: true,
      variable_overtime_period: 'month' as const, variable_overtime_threshold_hours: 8,
    };
    expect(aggregatePremiumMinutes([overtime, { ...weekly, id: 'weekly' }, { ...monthly, id: 'monthly' }], shifts))
      .toEqual({ overtime: 0, weekly: 0, monthly: 0 });
    expect(aggregatePremiumMinutes([types[0]], shifts)).toEqual({ night: 420 });
  });

  it('counts the day excess only once from multiple shifts and resets for a new day', () => {
    const shifts = [
      slot('2026-01-07', '07:00', '12:00'),
      slot('2026-01-07', '13:00', '18:00'),
      slot('2026-01-08', '07:00', '14:00'),
    ];
    expect(aggregatePremiumMinutes([overtime], shifts).overtime).toBe(120);
    expect(aggregatePremiumMinutes([overtime], [...shifts].reverse()).overtime).toBe(120);
  });

  it('counts excess only once in an ISO week and starts over on Monday', () => {
    const weekly = { ...overtime, overtime_daily_threshold_hours: null, overtime_weekly_threshold_hours: 8 };
    expect(aggregatePremiumMinutes([weekly], [
      slot('2026-01-03', '08:00', '13:00'),
      slot('2026-01-04', '08:00', '13:00'),
      slot('2026-01-05', '08:00', '13:00'),
    ]).overtime).toBe(120);
  });

  it('preserves rounding by independent days without repeating a fragmented day excess', () => {
    expect(aggregatePremiumMinutes([overtime], [
      slot('2026-01-07', '07:00', '15:00'),
      slot('2026-01-07', '16:00', '16:00:15'),
      slot('2026-01-07', '17:00', '17:00:15'),
      slot('2026-01-08', '07:00', '15:00:30'),
    ]).overtime).toBe(2);
    expect(aggregatePremiumMinutes([overtime], [
      slot('2026-01-07', '07:00', '15:00:30'),
      slot('2026-01-08', '07:00', '15:00:30'),
    ]).overtime).toBe(2);
  });

  it('does not pool sub-minute excess across separate ISO weeks', () => {
    const weekly = { ...overtime, overtime_daily_threshold_hours: null, overtime_weekly_threshold_hours: 8 };
    expect(aggregatePremiumMinutes([weekly], [
      slot('2026-01-07', '07:00', '15:00:20'),
      slot('2026-01-14', '07:00', '15:00:20'),
    ]).overtime).toBe(0);
  });

  it('leaves the existing combined daily and weekly calculation unchanged', () => {
    const combined = { ...overtime, overtime_weekly_threshold_hours: 9 };
    expect(aggregatePremiumMinutes([combined], [
      slot('2026-01-07', '07:00', '12:00'),
      slot('2026-01-07', '13:00', '18:00'),
    ]).overtime).toBe(240); // Known residual #241, not a final calculation policy.
  });

  it('preserves the prior overlapping daily/weekly rounding in a single slot', () => {
    const combined = { ...overtime, overtime_weekly_threshold_hours: 7.99 };
    expect(aggregatePremiumMinutes([combined], [
      slot('2026-01-07', '07:00', '15:00:36'), // 36s daily, 72s weekly, union is 72s
    ]).overtime).toBe(1);
  });

  it('does not repeat the excess even when source slots overlap', () => {
    expect(aggregatePremiumMinutes([overtime], [
      slot('2026-01-07', '08:00', '13:00'),
      slot('2026-01-07', '11:00', '16:00'),
    ]).overtime).toBe(120); // Slot durations are unchanged; overlap attribution is a separate policy.
  });

  it('honors the variable week or month instead of the standard limits, once per period', () => {
    const variable = {
      ...overtime,
      overtime_daily_threshold_hours: 1,
      overtime_weekly_threshold_hours: 1,
      variable_working_hours_enabled: true,
      variable_overtime_threshold_hours: 8,
    };
    const shifts = [
      slot('2026-01-29', '14:00', '20:00'),
      slot('2026-01-30', '14:00', '20:00'),
      slot('2026-02-01', '14:00', '19:00'), // Sunday belongs to the same week, but a new month.
      slot('2026-02-02', '14:00', '19:00'),
    ];
    expect(aggregatePremiumMinutes([{ ...variable, variable_overtime_period: 'week' }], shifts).overtime).toBe(540);
    expect(aggregatePremiumMinutes([{ ...variable, variable_overtime_period: 'month' }], shifts).overtime).toBe(360);
  });

  it('rounds variable month excess within each month before summing', () => {
    const variableMonth = {
      ...overtime,
      variable_working_hours_enabled: true,
      variable_overtime_period: 'month' as const,
      variable_overtime_threshold_hours: 8,
    };
    expect(aggregatePremiumMinutes([variableMonth], [
      slot('2026-01-07', '07:00', '15:00:30'),
      slot('2026-02-07', '07:00', '15:00:30'),
    ]).overtime).toBe(2);
  });
});
