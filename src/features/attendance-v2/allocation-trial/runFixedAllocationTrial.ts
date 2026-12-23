import 'server-only';

import {
  runAuthorizedFixedPayrollTrial, type FixedPayrollTrialReaders, type FixedPayrollTrialSelection,
} from '../fixed-payroll-trial/runAuthorizedFixedPayrollTrial';
import { calculateManualAllocationTrial } from './manualAllocationTrial';

export type FixedAllocationTrialReaders = FixedPayrollTrialReaders;

/** Fixed fictional #303 allowance/expense values only; there is no native provider. */
export function runFixedAllocationTrial(input: FixedPayrollTrialSelection, readers?: FixedAllocationTrialReaders) {
  return runAuthorizedFixedPayrollTrial(input, 'allocation', values => {
    const result = calculateManualAllocationTrial(values);
    return result.state === 'held' || result.state === 'trial' ? result : null;
  }, readers);
}
