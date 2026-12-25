import { describe, expect, it } from 'vitest';
import { parseOwnCurrentSchedule, parseOwnScheduleAdmission } from './ownCurrentSchedule';

const month = '2026-06';
const startAt = '2026-05-31T15:00:00.000000Z';
const endAt = '2026-06-30T15:00:00.000000Z';
const wire = (from: string, until: string) => ({
  status: 'visible-current-plan', month, segments: [{ status: 'current-plan', startAt: from, endAt: until }],
});

describe('bounded own schedule wire', () => {
  it('accepts both inclusive start and exclusive end without expanding the month', () => {
    expect(parseOwnCurrentSchedule(wire(startAt, endAt), month)).toMatchObject({
      window: { fromDateJst: '2026-06-01', untilDateJstExclusive: '2026-07-01' },
      segments: [{ startAt, endAt }],
    });
  });
  it('does not truncate an exact microsecond when checking a clipped interval', () => {
    expect(parseOwnCurrentSchedule(wire(startAt, '2026-05-31T15:00:00.000001Z'), month)).not.toBeNull();
    expect(parseOwnCurrentSchedule(wire('2026-05-31T14:59:59.999999Z', endAt), month)).toBeNull();
    expect(parseOwnCurrentSchedule(wire(startAt, '2026-06-30T15:00:00.000001Z'), month)).toBeNull();
    expect(parseOwnCurrentSchedule(wire(startAt, startAt), month)).toBeNull();
  });
  it('rejects a different month, malformed instant or unnecessary metadata', () => {
    expect(parseOwnCurrentSchedule(wire(startAt, endAt), '2026-07')).toBeNull();
    expect(parseOwnScheduleAdmission({ month: '2026-06\n', modeVersion: 1, grantVersion: 1 })).toBeNull();
    expect(parseOwnCurrentSchedule({ ...wire(startAt, endAt), month: '2026-06\n' }, '2026-06\n')).toBeNull();
    expect(parseOwnCurrentSchedule(wire('2026-05-31T15:00:00+00:00', endAt), month)).toBeNull();
    expect(parseOwnCurrentSchedule({ ...wire(startAt, endAt), clientId: 'other' }, month)).toBeNull();
  });
});
