import 'server-only';

import {
  runAuthorizedFixedPayrollTrial, type FixedPayrollTrialReaders, type FixedPayrollTrialSelection,
} from '../fixed-payroll-trial/runAuthorizedFixedPayrollTrial';
import { calculateManualPremiumTrial } from './calculateManualPremiumTrial';

/** Compares only fixed fictional additions with an explicit overlap assumption, not statutory pay. */
export function runFixedPremiumTrial(input: FixedPayrollTrialSelection, readers?: FixedPayrollTrialReaders) {
  return runAuthorizedFixedPayrollTrial(input, 'premium', values => {
    const result = calculateManualPremiumTrial(values);
    return result.state === 'held' || result.state === 'trial' ? result : null;
  }, readers);
}
