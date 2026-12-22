import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readVariablePeriodComparison, type VariablePeriodComparisonAuthority,
  type VariablePeriodComparisonEvidence, type VariablePeriodComparisonSelection,
} from './readVariablePeriodComparison';

vi.mock('server-only', () => ({}));
const at = (date: string) => Date.parse(date + 'T00:00:00+09:00') / 1_000;
const from = at('2027-02-01');
const selection: VariablePeriodComparisonSelection = {
  access: { actorKey: 'actor', scopeKey: 'office-employer-worker-period', channel: 'web', capability: 'view-detail', projection: 'comparison' },
  scope: { tenantId: 'tenant', organizationId: 'office', employerId: 'employer', staffId: 'staff' },
  period: { startSecond: from, endSecond: at('2027-03-01') },
};
const pin = {
  actualRevision: 'actual-5', approvalRevision: 'approvals-6', designatedScheduleRevision: 'original-7',
  calendarRevision: 'calendar-8', ruleRevision: 'rule-9', boundaryWeekRevisions: 'weeks-10', classificationRevision: 'du-11',
};
const before: VariablePeriodComparisonAuthority = {
  selection, grantVersion: 4,
  access: {
    selection: selection.access, mode: 'comparison', modeVersion: 2, resultVersion: 5,
    actor: { active: true, officeMembership: true, grants: ['view-detail'] },
    target: { tenantMatches: true, sameOffice: true, isSelf: false },
  },
  basis: { state: 'one-month-variable-comparison', weeklyLimitSeconds: 40 * 3600, versionPins: pin },
};
const work = (firstDay: boolean) => Array.from({ length: 20 }, (_, i) => {
  const time = from + i * 86_400 + 8 * 3600;
  return { startSecond: time, endSecond: time + (8 + (i === 0 && firstDay ? 2 : 0)) * 3600, classification: 'remaining' as const };
});
const evidence: VariablePeriodComparisonEvidence = {
  selection, status: 'approved-preclassification-complete', versionPins: pin, intervals: work(true),
};

beforeEach(() => vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());
function deps() {
  return {
    readCurrent: vi.fn<() => Promise<VariablePeriodComparisonAuthority | null>>().mockResolvedValue(before),
    readEvidence: vi.fn<() => Promise<VariablePeriodComparisonEvidence | null>>().mockResolvedValue(evidence),
  };
}

describe('authenticated guard around variable-period final comparison stage (#295)', () => {
  it('defaults OFF without the feature gate, explicit detail comparison or a trusted reader', async () => {
    const ports = deps();
    expect(await readVariablePeriodComparison(selection)).toEqual({ status: 'unavailable' });
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'unavailable' });
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    expect(await readVariablePeriodComparison({ ...selection, access: { ...selection.access, capability: 'view-own' } }, ports))
      .toEqual({ status: 'unavailable' });
    expect(await readVariablePeriodComparison({ ...selection, period: { ...selection.period, startSecond: from + 1 } }, ports))
      .toEqual({ status: 'unavailable' });
    expect(ports.readCurrent).not.toHaveBeenCalled();
    ports.readCurrent.mockResolvedValueOnce({
      ...before, access: { ...before.access, actor: { ...before.access.actor, grants: ['view-own'] } },
    });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'unavailable' });
    expect(ports.readEvidence).not.toHaveBeenCalled();
  });

  it('does not start the evidence reader if the runtime stops during the initial authority read', async () => {
    const ports = deps();
    ports.readCurrent.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return before;
    });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'unavailable' });
    expect(ports.readCurrent).toHaveBeenCalledTimes(1);
    expect(ports.readEvidence).not.toHaveBeenCalled();
  });

  it('uses exact 160h-cap arithmetic on proven D/U input and never returns binding IDs', async () => {
    const ports = deps();
    let result = await readVariablePeriodComparison(selection, ports);
    expect(ports.readCurrent).toHaveBeenCalledTimes(2);
    expect(ports.readEvidence).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      status: 'comparison-only', formalUse: 'not-evaluated',
      comparison: { workedSeconds: 162 * 3600, additionalPeriod: { numeratorSeconds: 7200 * 7, denominator: 7 } },
    });
    expect(JSON.stringify(result)).not.toMatch(/organizationId|staffId|employerId|scheduleRevision|actorKey|approvals-6/);
    ports.readEvidence.mockResolvedValueOnce({
      ...evidence,
      intervals: [...work(false), { startSecond: from + 16 * 3600, endSecond: from + 18 * 3600, classification: 'daily' }],
    });
    result = await readVariablePeriodComparison(selection, ports);
    expect(result).toMatchObject({
      status: 'comparison-only',
      comparison: { workedSeconds: 162 * 3600, excludedDailySeconds: 7200, additionalPeriod: { numeratorSeconds: 0 }, tailComparison: [] },
    });
  });

  it('holds missing designation, unresolved evidence and source version drift without fabricated work', async () => {
    const ports = deps();
    ports.readCurrent.mockResolvedValue({ ...before, basis: { state: 'unconfirmed' } });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'held', reason: 'basis-unconfirmed' });
    expect(ports.readEvidence).not.toHaveBeenCalled();

    ports.readCurrent.mockResolvedValue(before);
    ports.readEvidence.mockResolvedValueOnce({ ...evidence, status: 'unconfirmed', intervals: [] });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'held', reason: 'evidence-unconfirmed' });
    ports.readEvidence.mockResolvedValueOnce({ ...evidence, versionPins: { ...pin, designatedScheduleRevision: 'old' } });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'held', reason: 'stale-evidence' });
  });

  it('discards all results on revoke/regrant while obtaining evidence, even with a legitimate hold', async () => {
    const ports = deps();
    ports.readCurrent.mockResolvedValueOnce(before).mockResolvedValueOnce({ ...before, grantVersion: 7 });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'unavailable' });

    ports.readCurrent.mockResolvedValueOnce(before).mockResolvedValueOnce(null);
    ports.readEvidence.mockResolvedValueOnce(null);
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'unavailable' });

    ports.readEvidence.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return evidence;
    });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'unavailable' });
  });

  it('rejects unrelated subject, overlapping physical classifications and stale boundary weeks', async () => {
    const ports = deps();
    ports.readEvidence.mockResolvedValueOnce({ ...evidence, selection: {
      ...selection, scope: { ...selection.scope, tenantId: 'unrelated' },
    } });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'unavailable' });

    ports.readEvidence.mockResolvedValueOnce({ ...evidence, intervals: [...evidence.intervals, evidence.intervals[0]] });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'held', reason: 'invalid-evidence' });

    ports.readCurrent.mockResolvedValueOnce(before).mockResolvedValueOnce({
      ...before, basis: { state: 'one-month-variable-comparison', weeklyLimitSeconds: 40 * 3600,
        versionPins: { ...pin, boundaryWeekRevisions: 'fresh-weeks' } },
    });
    expect(await readVariablePeriodComparison(selection, ports)).toEqual({ status: 'held', reason: 'stale-evidence' });
  });
});
