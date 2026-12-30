import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readOwnPayroll, type PayrollTransaction } from './readOwnPayroll';

vi.mock('server-only', () => ({}));
beforeEach(() => vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());
const context = { actor: 'a', office: 'o', generation: 2, connector: 'c', workspace: 'w', worker: 's', publication: 'p' };
const current = {
  selection: context, ownWorker: 's', mode: 'formal', modeVersion: 1, resultVersion: 2,
  grantVersion: 3, consentVersion: 4, capabilityEnabled: true, selfPayrollEnabled: true, publicationCurrent: true,
  actor: { active: true, officeMembership: true, grants: ['view-own'] },
  target: { isSelf: true, sameOffice: true, tenantMatches: true },
  consent: { binding: context, active: true, identityConfirmationCurrent: true,
    grants: [{ operation: 'read', disclosure: 'payroll' }], independentlyApprovedSensitiveClasses: ['payroll'] },
} as const;
const unavailable = { state: 'unavailable' };
it('X05 追加許可、本人、接続世代を照合し監査後に合計だけを返す', async () => {
  const audit: unknown[] = [];
  let enabled = false;
  const transaction: PayrollTransaction = async (_, decide) => {
    const receipt = decide(enabled ? current : { ...current, consent: undefined });
    audit.push(receipt);
    return { receipt, grossYen: receipt.allowed ? 306150 : undefined };
  };
  expect(await readOwnPayroll(context, transaction)).toEqual(unavailable);
  enabled = true;
  expect(await readOwnPayroll({ ...context, worker: 'other' }, transaction)).toEqual(unavailable);
  expect(await readOwnPayroll(context, transaction)).toEqual({ state: 'available', grossYen: 306150 });
  expect(await readOwnPayroll({ ...context, generation: 3 }, transaction)).toEqual(unavailable);
  expect(audit).toEqual([false,false,true,false].map(allowed => ({ field: 'gross-yen', allowed, grantVersion: 3 })));
});
it('失効・公開取消・本人給与停止・監査失敗で金額を出さない', async () => {
  for (const change of [{ selfPayrollEnabled: false }, { publicationCurrent: false },
    { consent: { ...current.consent, active: false } }, { consent: { ...current.consent, independentlyApprovedSensitiveClasses: [] } },
    { target: { ...current.target, isSelf: false } }]) {
    expect(await readOwnPayroll(context, async (_, decide) =>
      ({ receipt: decide({ ...current, ...change }), grossYen: 100 }))).toEqual(unavailable);
  }
  expect(await readOwnPayroll(context, async (_, decide) => { decide(current); throw Error(); })).toEqual(unavailable);
  expect(await readOwnPayroll(context)).toEqual(unavailable);
});
