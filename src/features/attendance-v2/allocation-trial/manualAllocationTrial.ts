import 'server-only';

import { z } from 'zod';
import { computeGrossPayDraft, type GrossPayComponentInput } from '../gross-pay/grossPayComponents';
import type { AllocationTrialResult, TrialLine } from './allocationTrialModel';

const milliYenPerYen = BigInt(1000);
const optionalWhole = z.string().regex(/^(?:0|[1-9][0-9]{0,6})?$/);
const optionalDistanceKm = z.string().regex(/^(?:(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,3})?)?$/);
const fields = z.strictObject({
  qualificationYen: optionalWhole,
  visitCount: z.string().regex(/^(?:0|[1-9][0-9]{0,3})?$/),
  visitRateYen: optionalWhole,
  distanceKm: optionalDistanceKm,
  distanceRateYen: optionalWhole,
  parkingYen: optionalWhole,
});

function exactDecimalFromMilliYen(milliYen: bigint): string {
  const whole = milliYen / milliYenPerYen;
  const fraction = (milliYen % milliYenPerYen).toString().padStart(3, '0').replace(/0+$/, '');
  return fraction === '' ? whole.toString() : `${whole}.${fraction}`;
}

function metres(km: string): bigint {
  const [whole, fraction = ''] = km.split('.');
  return BigInt(whole) * milliYenPerYen + BigInt(fraction.padEnd(3, '0'));
}

/** Only hypothetical inputs. No classification inference, proof of approved rows, or pay rounding. */
export function calculateManualAllocationTrial(input: unknown): AllocationTrialResult {
  const parsed = fields.safeParse(input);
  if (!parsed.success) return { state: 'held', reason: 'invalid' };
  const v = parsed.data;
  if ((v.visitCount === '') !== (v.visitRateYen === '') || (v.distanceKm === '') !== (v.distanceRateYen === '')) {
    return { state: 'held', reason: 'partial-pair' };
  }
  if (Object.values(v).every(value => value === '')) return { state: 'held', reason: 'empty' };

  const manual = { ref: 'manual-assumptions', version: 'scenario-v1' };
  const snapshotVersion = 'scenario-v1';
  const wageInput: GrossPayComponentInput[] = [];
  if (v.qualificationYen !== '') wageInput.push({
    id: 'qualification', component: 'qualification', snapshotVersion, source: manual,
    kind: 'supplied', amountYen: v.qualificationYen,
  });
  if (v.visitCount !== '') wageInput.push({
    id: 'visit', component: 'visit', snapshotVersion, source: manual, kind: 'calculated',
    quantity: { unit: 'visit', value: Number(v.visitCount) },
    rate: { ref: 'manual-visit-rate', version: manual.version, unit: 'visit', yen: v.visitRateYen },
  });

  const wages: TrialLine[] = [];
  let wageTotalYen: string | null = null;
  if (wageInput.length > 0) {
    const gross = computeGrossPayDraft({ snapshotVersion, lines: wageInput, rounding: 'none' });
    if (gross.status !== 'draft' || gross.exactTotalYen.denominator !== '1') return { state: 'held', reason: 'invalid' };
    for (const line of gross.lines) {
      if ((line.id !== 'qualification' && line.id !== 'visit') || line.exactYen.denominator !== '1') {
        return { state: 'held', reason: 'invalid' };
      }
      wages.push({ kind: line.id, yen: line.exactYen.numerator });
    }
    wageTotalYen = gross.exactTotalYen.numerator;
  }

  let expenseTotal = BigInt(0);
  const expenses: TrialLine[] = [];
  if (v.distanceKm !== '') {
    const distanceMilliYen = metres(v.distanceKm) * BigInt(v.distanceRateYen);
    expenseTotal += distanceMilliYen;
    expenses.push({ kind: 'distance', yen: exactDecimalFromMilliYen(distanceMilliYen) });
  }
  if (v.parkingYen !== '') {
    expenseTotal += BigInt(v.parkingYen) * milliYenPerYen;
    expenses.push({ kind: 'parking', yen: v.parkingYen });
  }
  return { state: 'trial', wages, wageTotalYen, expenses,
    expenseTotalYen: expenses.length > 0 ? exactDecimalFromMilliYen(expenseTotal) : null };
}
