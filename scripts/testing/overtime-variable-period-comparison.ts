/** Compatibility harness for #295 synthetic comparisons. Synthetic markers
 * are test-only and are never accepted by the authenticated comparison service. */
import {
  compareVariablePeriodTail,
  type PreclassifiedVariableWork,
} from '../../src/features/attendance-v2/work-regimes/compareVariablePeriodTail';
import type { SyntheticSpan } from './overtime-v2-synthetic';

export type PreclassifiedSyntheticWork = PreclassifiedVariableWork;

type Input = Readonly<{
  regime: 'one-month-variable' | 'ordinary';
  schedule: 'preconfirmed-synthetic' | 'unconfirmed';
  coverage: 'complete-synthetic' | 'incomplete';
  window: SyntheticSpan;
  weeklyLimitSeconds: number;
  work: readonly PreclassifiedSyntheticWork[];
}>;

export function compareSyntheticVariablePeriod(input: Input) {
  const incomplete = (reason: 'regime' | 'schedule' | 'coverage') => ({ status: 'incomplete', reason } as const);
  if (input.regime !== 'one-month-variable') return incomplete('regime');
  if (input.schedule !== 'preconfirmed-synthetic') return incomplete('schedule');
  if (input.coverage !== 'complete-synthetic') return incomplete('coverage');
  return compareVariablePeriodTail(input);
}
