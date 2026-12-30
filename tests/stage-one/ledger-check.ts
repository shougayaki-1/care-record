// Run separately with node --import tsx --test tests/stage-one/ledger-check.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, makeLedger, type Saved } from './ledger';

const scope = { office: 'test', worker: 'assigned', author: 'submitter', reviewer: 'approver', client: 'recipient' };
const row: Saved = {
  record: 'visit', revision: 'first', start: '09:00', end: '10:30', day: '2026-12-01', seconds: 5400,
  service: 1.5, travel: 0, confirmed: false,
};
test('reconciles the stored service version independently from claims, debit and separate activity', () => {
  const plan = fixture('allowance_shortfall', '2026-12');
  const ledger = makeLedger(plan, scope);
  ledger.verify(row, 0, false);
  ledger.verify({ ...row, confirmed: true }, 0, true);
  for (const change of [{ seconds: 3600, service: 1 }, { day: '2026-12-02' }, { end: '10:00' }, { revision: '' }]) {
    assert.throws(() => ledger.verify({ ...row, ...change }, 0, false));
  }
  assert.throws(() => ledger.verify(row, 0, true));
  assert.throws(() => makeLedger(plan, { ...scope, reviewer: scope.author }));
});
test('uses independently confirmed stops and holds changed route evidence', () => {
  const plan = structuredClone(fixture('direct', '2026-12'));
  const actual = { ...row, end: '10:00', seconds: 3600, service: 1 };
  const ledger = makeLedger(plan, scope);
  ledger.verify(actual, 0, false);
  plan.route[0] = 'office';
  assert.throws(() => ledger.verify(actual, 0, false));
  assert.throws(() => makeLedger(plan, scope).verify(actual, 0, false));
});
test('never substitutes a shortened service or a missing ancillary interval', () => {
  const plan = structuredClone(fixture('allowance_shortfall', '2026-12'));
  assert(plan.primary);
  plan.primary.noteStart--;
  assert.throws(() => makeLedger(plan, scope).verify(row, 0, false));
});
