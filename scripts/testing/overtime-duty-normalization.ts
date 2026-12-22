// Historical synthetic entry shape; calculation remains in one shared kernel.
import { normalizeDuty, type DutyEvidence } from '../../src/features/attendance-v2/comparison-service/kernels/normalizeDuty';

export type SyntheticDutyEvidence = DutyEvidence;
type Input = Omit<Parameters<typeof normalizeDuty>[0], 'coverage'> & { coverage: 'complete-synthetic' | 'incomplete' };
export function normalizeSyntheticDuty(input: Input) {
  return normalizeDuty({ ...input, coverage: input.coverage === 'complete-synthetic' ? 'complete' : 'incomplete' });
}
