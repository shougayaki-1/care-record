import { expect, test } from 'vitest';
import { outlook, outlookAmounts } from './hourlyOutlook';

const row = { from: '2028-02-16', through: '2028-03-14', asOf: '2028-03-01', second: 0,
  worked: 284400, remaining: 192600, hourly: 1600, allowance: 18000 };

test('控除前見込みと実績、残予定、手当を原精度で別表示する', () => {
  expect(outlookAmounts(outlook.parse(row))).toEqual({
    actual: '126,400円', planned: '85,600円', allowance: '18,000円', total: '230,000円',
  });
  expect(outlookAmounts(outlook.parse({ ...row, hourly: 1, worked: 1, remaining: 3599, allowance: 0 })))
    .toEqual({ actual: '1/3600円', planned: '3599/3600円', allowance: '0円', total: '1円' });
});

test('本人に公開した期間と一致する内訳だけを使う', () => {
  for (const change of [
    { from: '2028-01-01' }, { through: '2028-02-29' }, { asOf: '2028-03-15' },
    { second: 86400 }, { remaining: 14 * 86400 + 1 }, { worked: 14 * 86400 + 1 },
    { hourly: 0 }, { allowance: undefined }, { allowance: Number.MAX_SAFE_INTEGER + 1 },
    { remaining: null }, { worked: -1 }, { hourly: 0.5 }, { staff: 'unexpected' },
  ]) expect(outlook.safeParse({ ...row, ...change }).success).toBe(false);
  expect(outlook.parse({ ...row, remaining: 0 }).remaining).toBe(0);
});
