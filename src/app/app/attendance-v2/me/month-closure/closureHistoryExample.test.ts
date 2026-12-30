import { expect, it } from 'vitest';
import { closureHistoryExample, firstClosed } from './closureHistoryExample';

it('displays only independently declared, fictional snapshots and retains the previous version', () => {
  const first = closureHistoryExample('initial');
  const second = closureHistoryExample('reclosed');
  expect(first).toMatchObject({ current: firstClosed, previous: null, differenceSeconds: null });
  expect(second).toMatchObject({ current: { seconds: 30_600 }, previous: firstClosed, differenceSeconds: 1_800 });
  expect(closureHistoryExample('initial')).toEqual(first);
});

it('keeps the former closed version separate from newly approved actuals while current is not closed', () => {
  for (const id of ['corrected', 'reopened'] as const) {
    expect(closureHistoryExample(id)).toMatchObject({ current: null, previous: firstClosed, comparedSeconds: 30_600, differenceSeconds: 1_800 });
  }
});

it('preserves the former evidence but neither infers zero nor reuses the previous actuals when current is unverified', () => {
  expect(closureHistoryExample('unverified')).toMatchObject({ current: null, previous: firstClosed, comparedSeconds: null, differenceSeconds: null });
});
