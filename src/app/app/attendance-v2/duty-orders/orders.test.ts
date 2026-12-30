import { expect, it } from 'vitest';
import { parseDutyOrders } from './orders';

const workDate = '2026-12-23';
const startSecond = Date.parse(workDate + 'T09:00:00+09:00') / 1000;
const card = {
  status: 'ready', workDate, strategy: 'exceptions', worker: '合成職員',
  sourceRevision: null, intervals: [{ kind: 'work', startSecond, endSecond: startSecond + 60 }],
  workedSeconds: 60, signed: false, policyVersion: 1,
  basis: '15100000-5000-4000-8000-000000000001', expiresAt: '2027-01-01T00:00:00+09:00',
};
const orderId = '15100000-5000-4000-8000-000000000002';

it('事前の勤務区間を個別審査と同じ秒精度で確認する', () => {
  expect(parseDutyOrders([{ orderId, card }], workDate)?.[0].intervals).toEqual([
    { kind: 'work', from: '09:00:00', until: '09:01:00' },
  ]);
});
it('当日以外、重複、秒数の違い、提出前の自己承認を表示しない', () => {
  expect(parseDutyOrders([{ orderId, card }], '2026-12-24')).toBeNull();
  expect(parseDutyOrders([{ orderId, card }, { orderId, card }], workDate)).toBeNull();
  for (const mismatch of [{ workedSeconds: 59 }, { strategy: 'self-first' }, { sourceRevision: 2 }]) {
    expect(parseDutyOrders([{ orderId, card: { ...card, ...mismatch } }], workDate)).toBeNull();
  }
});
