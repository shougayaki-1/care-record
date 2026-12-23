import 'server-only';

import { z } from 'zod';
import { computeGrossPayDraft, type GrossPayComponentInput } from '../gross-pay/grossPayComponents';
import type { GrossTrialLine, GrossTrialResult } from './manualGrossTrialModel';

const row = z.strictObject({
  unit: z.enum(['hour', 'day', 'month', 'visit', 'shift', 'supplied']),
  quantity: z.string().regex(/^(?:0|[1-9][0-9]{0,7})?$/),
  rate: z.string().regex(/^(?:(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,6})?)?$/),
});
const scenario = z.strictObject({
  rows: z.array(row).min(1).max(6),
  rounding: z.enum(['none', 'floor', 'ceiling', 'half-up']),
});

export function calculateManualGrossTrial(input: unknown): GrossTrialResult {
  const request = scenario.safeParse(input);
  if (!request.success) return { state: 'held', reason: 'invalid' };
  const { rows, rounding } = request.data;
  const source = { ref: 'manual-scenario', version: 'gross-assumptions-v1' };
  const lines: GrossPayComponentInput[] = [];
  const retained: GrossTrialLine[] = [];

  for (const [index, entered] of rows.entries()) {
    if (entered.quantity === '' && entered.rate === '') continue;
    const supplied = entered.unit === 'supplied';
    if (entered.rate === '' || (supplied ? entered.quantity !== '' : entered.quantity === '')) {
      return { state: 'held', reason: 'incomplete' };
    }
    const id = `manual-${index + 1}`;
    const identity = { id, component: id, snapshotVersion: source.version, source };
    if (entered.unit === 'supplied') {
      lines.push({ ...identity, kind: 'supplied', amountYen: entered.rate });
    } else {
      lines.push({ ...identity, kind: 'calculated',
        quantity: { unit: entered.unit === 'hour' ? 'second' : entered.unit, value: Number(entered.quantity) },
        rate: { ref: `${id}-rate`, unit: entered.unit, version: source.version, yen: entered.rate } });
    }
    retained.push(entered);
  }
  if (!lines.length) return { state: 'held', reason: 'empty' };
  const result = computeGrossPayDraft({ snapshotVersion: source.version, lines, rounding });
  if (result.status !== 'draft') return { state: 'held', reason: 'invalid' };
  return { state: 'trial', amounts: result.lines.map((line, index) => ({ ...retained[index], exactYen: line.exactYen })),
    exactTotalYen: result.exactTotalYen, rounding: result.rounding, roundedTotalYen: result.roundedTotalYen };
}
