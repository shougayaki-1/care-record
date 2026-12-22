import 'server-only';

import { z } from 'zod';
import { selectFixedPremiums } from '../premium-overlap/selectFixedPremiums';
import type { PremiumTrialResult } from './manualPremiumTrialModel';

const amount = z.string().regex(/^(?:0|[1-9][0-9]{0,6})$/);
const inputs = z.strictObject({ choice: z.enum(['all', 'max-ab']), a: amount, b: amount, c: amount });

/**
 * Only explicit fictional assumptions about three fixed additions. No independent
 * inventory, approval, duty categorization, statutory rate or legal conclusion is fabricated.
 */
export function calculateManualPremiumTrial(request: unknown): PremiumTrialResult {
  const validated = inputs.safeParse(request);
  if (!validated.success) return { state: 'held', reason: 'invalid' };
  const { choice, a, b, c } = validated.data;
  const amounts = { a: Number(a), b: Number(b), c: Number(c) };
  const ids = ['a', 'b', 'c'] as const;
  const assumption = choice === 'max-ab' ? new Map([['a', 'either-a-or-b'], ['b', 'either-a-or-b']]) : new Map<string, string>();
  const arithmetic = selectFixedPremiums(ids.map(id => ({ id, syntheticYen: amounts[id] })), assumption);
  if (arithmetic.status === 'held') return { state: 'held', reason: arithmetic.reason === 'unresolved-max-tie' ? 'tie' : 'invalid' };
  return { state: 'trial', choice, totalYen: arithmetic.syntheticFixedExtrasYen,
    entries: ids.map(item => ({ item, yen: amounts[item], included: arithmetic.includedFixedIds.includes(item) })) };
}
