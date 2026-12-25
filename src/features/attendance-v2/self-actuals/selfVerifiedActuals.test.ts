import { describe, expect, it } from 'vitest';
import { parseSelfVerifiedActuals } from './selfVerifiedActuals';

const period = { month: '2026-06', startDate: '2026-06-01', endDate: '2026-06-30', selectedDate: null };
function wire(overrides: Record<number, Record<string, unknown>> = {}, asOf = '2026-07-01', selectedDate: string | null = null) {
  return {
    status: 'available', month: period.month, asOf, selectedDate,
    days: Array.from({ length: 30 }, (_, i) => ({
      state: 'unknown', reason: 'no-confirmed-evidence',
      ...(overrides[i] ?? {}),
      date: `2026-06-${String(i + 1).padStart(2, '0')}`,
    })).map((d: Record<string, unknown>) => {
      if (d.state !== 'unknown') delete d.reason;
      return d;
    }),
  };
}

describe('self verified attendance wire contract', () => {
  it('never misrepresents missing work, pending totals or historic versions as verified', () => {
    const observed = wire({
      0: { state: 'pending', seconds: 25_200, previousApprovedSeconds: 21_600 },
      1: { reason: 'recheck-required', previousApprovedSeconds: 21_600 },
      2: { reason: 'evidence-conflict' },
    });
    expect(parseSelfVerifiedActuals(observed, period)).toMatchObject({
      verifiedSubtotalSeconds: null, verifiedDayCount: 0, coveredMonth: false,
    });
  });

  it('retains the last approved correction as display-only while a newer correction is pending or remanded', () => {
    const observed = wire({
      0: { state: 'pending', seconds: 27_000, previousApprovedSeconds: 25_200 },
      1: { state: 'remanded', previousApprovedSeconds: 21_600 },
      2: { state: 'verified-work', seconds: 21_600 },
    });
    const result = parseSelfVerifiedActuals(observed, period);
    expect(result?.days[0]).toMatchObject({ state: 'pending', seconds: 27_000, previousApprovedSeconds: 25_200 });
    expect(result?.days[1]).toMatchObject({ state: 'remanded', previousApprovedSeconds: 21_600 });
    expect(result).toMatchObject({ verifiedSubtotalSeconds: 21_600, verifiedDayCount: 1, coveredMonth: false });
    expect(parseSelfVerifiedActuals(wire({ 0: { state: 'pending', seconds: 27_000, previousApprovedSeconds: -1 } }), period)).toBeNull();
  });

  it('includes positive verified time and explicit signed zero but refuses to certify a partial month', () => {
    const observed = wire({
      0: { state: 'verified-work', seconds: 25_200, previousApprovedSeconds: 21_600 },
      1: { state: 'confirmed-nonwork', seconds: 0 },
      2: { state: 'pending', seconds: 25_200 },
    });
    expect(parseSelfVerifiedActuals(observed, period)).toMatchObject({
      verifiedSubtotalSeconds: 25_200, verifiedDayCount: 2, coveredMonth: false,
    });
  });

  it('does not confuse an entirely explicit nonwork month with missing evidence', () => {
    const rows = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i, { state: 'confirmed-nonwork', seconds: 0 }]));
    expect(parseSelfVerifiedActuals(wire(rows), period)).toMatchObject({
      verifiedSubtotalSeconds: 0, verifiedDayCount: 30, coveredMonth: true,
    });
    expect(parseSelfVerifiedActuals(wire(rows, '2026-06-30'), period)?.coveredMonth).toBe(false);
  });

  it('exposes verified visit times for the selected day only and does not total them', () => {
    const rows = { 0: { reason: 'visit-only', verifiedVisits: [[10_800, 14_400]] } };
    expect(parseSelfVerifiedActuals(wire(rows, '2026-07-01', '2026-06-01'),
      { ...period, selectedDate: '2026-06-01' })).toMatchObject({ verifiedSubtotalSeconds: null, verifiedDayCount: 0 });
    expect(parseSelfVerifiedActuals(wire(rows), period)).toBeNull();
  });

  it('rejects malformed, mixed-scope or inconsistent date and evidence payloads', () => {
    for (const data of [
      { ...wire(), month: '2026-05' }, { ...wire(), days: wire().days.slice(1) },
      { ...wire(), days: [...wire().days].reverse() }, wire({ 0: { state: 'future' } }),
      wire({ 0: { state: 'confirmed-nonwork', seconds: 1 } }),
      wire({ 0: { state: 'verified-work', seconds: 0 } }),
      wire({ 0: { reason: 'identity-unconfirmed', previousApprovedSeconds: 3_600 } }),
      wire({ 0: { clientId: 'unexpected' } }),
    ]) expect(parseSelfVerifiedActuals(data, period)).toBeNull();
  });
});
