import 'server-only';

import {
  runAuthorizedFixedPayrollTrial, type FixedPayrollTrialReaders, type FixedPayrollTrialSelection,
} from '../fixed-payroll-trial/runAuthorizedFixedPayrollTrial';
import { calculateManualGrossTrial } from './calculateManualGrossTrial';

/** Fictional, fixed, exact calculations only; never returns the input rate or the worked quantity. */
export function runFixedBasePayTrial(input: FixedPayrollTrialSelection, readers?: FixedPayrollTrialReaders) {
  return runAuthorizedFixedPayrollTrial(input, 'base-pay', values => {
    const result = calculateManualGrossTrial(values);
    if (result.state === 'held') return result;
    if (result.state !== 'trial') return null;
    return {
      state: 'trial' as const,
      amounts: result.amounts.map(({ unit, exactYen }) => ({ unit, exactYen })),
      exactTotalYen: result.exactTotalYen,
      rounding: result.rounding,
      roundedTotalYen: result.roundedTotalYen,
    };
  }, readers);
}
