// #282. Independent, versioned synthetic input only. No operational claims or billing data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { reconcileSyntheticRecordWork } from '../../src/features/attendance-v2/synthetic/recordWorkReconciliation';
import { projectServiceAllowance } from '../../src/features/attendance-v2/support-capacity/serviceAllowanceProjection';
import { DEFAULT_TEMPLATE } from '../../src/constants/formTemplates';

export const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export type Scenario = 'standard' | 'direct' | 'allowance_shortfall';
export type Mode = 'off' | 'comparison' | 'stopped';
export type Assignment = { office: string; worker: string; client: string; author: string; reviewer: string };
export type Saved = {
  day: string; start: string; end: string; seconds: number; service: number; travel: number;
  record: string; revision: string; confirmed: boolean;
};
const standard = { start: '09:00', end: '10:00', service: '1', travel: '0.5', amount: '0' };
// Entered service inputs, primary route confirmations and the reviewer ledger
// are separate. Never compute a claim, allowance or route from a saved duration.
const inputs = {
  standard,
  direct: { ...standard, travel: '0' },
  allowance_shortfall: { ...standard, end: '10:30', service: '1.5', travel: '0' },
};
const routes = {
  standard: ['office', 'visit', 'office'],
  direct: ['home', 'visit', 'home'],
  allowance_shortfall: ['office', 'visit', 'office'],
};
const x01 = {
  openingSeconds: 3600, approvedClaimSeconds: 3600, postedDebitSeconds: 3600,
  workStart: 32400, workEnd: 37800, noteStart: 37800, noteEnd: 38700, officeBurdenSeconds: 1800,
};
export function fixture(scenario: Scenario, month: string) {
  assert.match(month, /^20\d\d-(0[1-9]|1[012])$/);
  const days = Array.from({ length: 20 }, (_, i) => month + '-' + String(i + 1).padStart(2, '0'));
  assert(!DEFAULT_TEMPLATE.some(item => item.required));
  return {
    version: 'stage-one-1', scenario, days, route: routes[scenario], template: hash(DEFAULT_TEMPLATE),
    primary: scenario === 'allowance_shortfall' ? x01 : null, input: inputs[scenario],
    roles: ['record-author', 'independent-office-reviewer'],
  };
}
export function makeLedger(plan: ReturnType<typeof fixture>, scope: Assignment) {
  assert.equal(new Set(Object.values(scope)).size, 5);
  const entries = plan.days.map(day => {
    const id = hash([scope, day]);
    const route = { id, day, employee: scope.worker, stops: [...plan.route], reviewer: scope.reviewer };
    const claim = plan.primary && { id, approved: plan.primary.approvedClaimSeconds, by: scope.reviewer };
    const note = plan.primary && { id, start: plan.primary.noteStart, end: plan.primary.noteEnd, author: scope.author };
    const limit = plan.primary && { id, remaining: plan.primary.openingSeconds, debit: plan.primary.postedDebitSeconds };
    const burden = plan.primary && { id, seconds: plan.primary.officeBurdenSeconds, by: scope.reviewer };
    return { route, claim, note, limit, burden, revision: hash([route, claim, note, limit, burden]) };
  });
  // The examiner sees the planned roster, not the worker's submitted values.
  const frozen = hash([plan, scope, entries]);
  function verify(row: Saved, index: number, final: boolean) {
    const entry = entries[index];
    const { route, claim, note, limit, burden } = entry;
    assert.equal(frozen, hash([plan, scope, entries]));
    assert.equal(row.day, plan.days[index]);
    assert.equal(row.start, plan.input.start);
    assert.equal(row.end, plan.input.end);
    assert.equal(row.seconds, row.service * 3600);
    assert.equal(row.service, Number(plan.input.service));
    assert.equal(row.travel, Number(plan.input.travel));
    assert.equal(row.confirmed, final);
    assert.equal(route.employee, scope.worker);
    assert.notEqual(route.reviewer, scope.author);
    if (plan.scenario === 'direct') assert.deepEqual(route.stops, ['home', 'visit', 'home']);
    if (plan.scenario !== 'allowance_shortfall') return;
    assert(claim && note && limit && burden);
    assert(claim.by === scope.reviewer && burden.by === scope.reviewer && note.author !== claim.by);
    assert.equal(row.seconds, x01.workEnd - x01.workStart);
    assert(note.start >= x01.workEnd && note.end > note.start);
    const provided = { revision: row.revision, seconds: row.seconds };
    const billing = { revision: hash(claim), seconds: claim.approved, status: 'approved' as const };
    const ancillary = { revision: hash(note), seconds: note.end - note.start };
    const record = reconcileSyntheticRecordWork({
      provided, billing, ancillary, intervals: 'verified_disjoint',
      nonBillableEvidence: {
        kind: 'verified_office_burden', providedRevision: provided.revision, billingRevision: billing.revision,
        providedSeconds: x01.workEnd - x01.workStart, billableSeconds: claim.approved,
      },
    });
    assert.equal(record.confirmedOfficeBurdenSeconds, burden.seconds);
    assert.equal(record.confirmedWorkSeconds, 6300);
    assert.equal(record.provisionSubmission, 'unchanged');
    // One independent time entitlement per visit day. No overlap or inferred debit.
    const end = new Date(Date.parse(row.day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    const allowanceScope = {
      officeId: scope.office, beneficiaryId: scope.client, allowanceId: limit.id,
      startJstDate: row.day, endJstDateExclusive: end, unit: 'seconds' as const,
    };
    const activityRevision = hash([entry.revision, row.revision]);
    const pin = { scope: allowanceScope, asOfJstDate: row.day, allowanceRevision: hash(limit), activityRevision };
    const base = {
      scope: allowanceScope, visitId: row.record, visitRevision: row.revision, reconciliationRevision: hash(record),
      provisionRevision: provided.revision, providedSeconds: row.seconds, claimRevision: billing.revision,
      approvedClaimSeconds: billing.seconds,
    };
    const result = projectServiceAllowance(pin, {
      pin, coverage: 'complete', allowanceSeconds: limit.remaining,
      visits: [{
        state: 'realized', scope: allowanceScope, activityRevision, serviceJstDate: row.day, visitId: row.record,
        sourceRevision: row.revision, providedSeconds: row.seconds, postedDebitSeconds: limit.debit,
        currentWorkRevision: ancillary.revision, currentReconciliation: base,
        verifiedWork: {
          scope: allowanceScope, activityRevision, visitId: row.record, visitRevision: row.revision,
          workRevision: ancillary.revision, providedSeconds: row.seconds, ancillarySeconds: ancillary.seconds,
          intervals: 'verified_disjoint',
        },
        confirmedOfficeBurden: { base, seconds: burden.seconds },
      }],
    });
    assert.deepEqual(result.posted, { state: 'known', value: { debitSeconds: 3600, remainingSeconds: 0, excessSeconds: 0 } });
    for (const [name, value] of Object.entries({ provided: 5400, approvedClaim: 3600, verifiedWork: 6300,
      unclaimedProvision: 1800, confirmedOfficeBurden: 1800 }) as [keyof typeof result, number][]) {
      assert.deepEqual(result[name], { state: 'known', value });
    }
  }
  return { verify, frozen };
}
