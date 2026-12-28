/**
 * #301/#302, §11 Q39–42. Exact, read-only calculation on the bounded native
 * projection only. No wage/result writer, output, payment, or rate guessing.
 * This module is arithmetic, not permission to see someone else's amounts.
 */
import { z } from 'zod';
import {
  calculateOrdinaryCandidate, type OrdinaryCalculationFrame,
} from '../ordinary-calculation/calculateOrdinaryCandidate';
import { confirmedFinalYenCeiling, priorAmountModes } from '../payroll-policy/amountRounding';

export const payrollCategories = ['ordinary-overtime', 'over60', 'holiday', 'night'] as const;
type Category = typeof payrollCategories[number];
const legalMinimumBps = {
  'ordinary-overtime': 2500, over60: 5000, holiday: 3500, night: 2500,
} satisfies Record<Category, number>;
const category = z.enum(payrollCategories);
const wholeYen = z.string().regex(/^(?:0|[1-9][0-9]{0,7}|100000000)$/u).refine(s => !/\s/u.test(s));
const hourlyYen = z.string().regex(/^(?:[1-9][0-9]{0,5}|1000000)$/u).refine(s => !/\s/u.test(s));
const label = z.string().min(1).max(120).refine(s => s === s.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s));
const limitBps = z.number().int().min(0).max(100000);
const moneyFields = {
  sourceKind: z.enum(['internal', 'external-confirmed']),
  sourceFamily: z.enum(['legacy-manual', 'visit-included']),
  hourlyYen,
  statutory: z.array(z.strictObject({
    category, requiredBps: limitBps, proposedBps: limitBps,
  })).length(4),
  allowances: z.array(z.strictObject({
    label, amountYen: wholeYen, creditCategory: category.nullable(),
    stackingMode: z.enum(['coexist', 'max-fixed']),
    stackingGroup: z.string().regex(/^[a-f0-9]{64}$/u).length(64).nullable(),
  })).max(99),
  expenses: z.array(z.strictObject({ label, amountYen: wholeYen })).max(99),
};
export const ordinaryPayrollMoneySchema = z.discriminatedUnion('roundingMode', [
  z.strictObject({ ...moneyFields, roundingMode: z.enum(priorAmountModes) }),
  z.strictObject({
    ...moneyFields, roundingMode: z.literal(confirmedFinalYenCeiling),
    roundingPin: z.string().length(64).regex(/^[a-f0-9]{64}$/u),
  }),
]).refine(m => m.statutory.every((line, i) => line.category === payrollCategories[i])
  && m.allowances.length + m.expenses.length <= 99);
export type OrdinaryPayrollMoney = z.infer<typeof ordinaryPayrollMoneySchema>;
export type OrdinaryPayrollCandidateHeldReason =
  'source'|'master'|'value'|'actual'|'rule'|'scope'|'boundary'|'rounding'|'basis'|'credit'|'eligibility'|'overlap'|'versions';
type Period = Readonly<{ periodStart: string; periodEndExclusive: string }>;
export type ExactYen = Readonly<{ numeratorYen: string; denominator: string }>;
type StatutoryLine = Readonly<{
  category: Category; seconds: number; requiredBps: number; proposedBps: number;
  required: ExactYen; proposed: ExactYen; creditApplied: ExactYen; shortfall: ExactYen;
}>;
type MonetaryView = Readonly<{
  sourceFamily: OrdinaryPayrollMoney['sourceFamily'];
  hourlyYen: string; workedSeconds: number; base: ExactYen; statutory: readonly StatutoryLine[];
  overtimeNightSeconds: number; holidayNightSeconds: number;
  discretionary: readonly Readonly<{
    label: string; amount: ExactYen; selected: boolean; creditApplied: ExactYen;
    creditCategory: Category | null; stackingMode: OrdinaryPayrollMoney['allowances'][number]['stackingMode'];
    comparisonGroup: number | null;
  }>[];
  expenses: readonly Readonly<{ label: string; amount: ExactYen }>[];
  totalStatutoryRequired: ExactYen; totalShortfall: ExactYen;
  totalProposedStatutory: ExactYen; selectedAllowanceTotal: ExactYen; proposedGross: ExactYen;
  expenseTotal: ExactYen; formalPayroll: false;
}>;
export type OrdinaryPayrollCandidateView = Period & (
  | Readonly<{ status: 'held'; reason: OrdinaryPayrollCandidateHeldReason }>
  | (MonetaryView & (
    | Readonly<{ status: 'candidate'; sourceKind: 'internal'; finalGrossYen?: number;
      reviewState: 'shortfall-held' | 'no-shortfall-in-supported-scope' }>
    | Readonly<{ status: 'internal-comparison'; sourceKind: 'external-confirmed';
      reviewState: 'internal-comparison-only' | 'shortfall-held' }>
  ))
);

const ZERO = BigInt(0);
const BPS = BigInt(10000);
const UNITS_PER_YEN = BigInt(3600) * BPS;
const positive = (v: bigint) => v > ZERO ? v : ZERO;
const amount = (v: string) => BigInt(v) * UNITS_PER_YEN;
function exact(units: bigint): ExactYen {
  let a = units;
  let b = UNITS_PER_YEN;
  while (b) [a, b] = [b, a % b];
  return { numeratorYen: (units / a).toString(), denominator: (UNITS_PER_YEN / a).toString() };
}

/**
 * Use the same calculated work intervals as the time-only screen; only
 * verified categories participate. All additions and subtraction happen in
 * one common integer unit, then ratios reduce without truncation or rounding.
 */
export function calculateOrdinaryPayrollCandidate(
  frame: OrdinaryCalculationFrame,
  provided: OrdinaryPayrollMoney,
): OrdinaryPayrollCandidateView {
  const period = { periodStart: frame.periodStart, periodEndExclusive: frame.periodEndExclusive };
  const hold = (reason: OrdinaryPayrollCandidateHeldReason): OrdinaryPayrollCandidateView =>
    ({ ...period, status: 'held', reason });
  const input = ordinaryPayrollMoneySchema.safeParse(provided);
  if (!input.success) return hold('value');
  const m = input.data;
  if (m.roundingMode === 'documented-final-held'
    || (m.roundingMode === confirmedFinalYenCeiling && m.sourceKind !== 'internal')) return hold('rounding');
  const time = calculateOrdinaryCandidate(frame);
  if (time.status === 'held') {
    if (time.reason === 'boundary' || time.reason === 'period') return hold('boundary');
    if (time.reason === 'rule') return hold('rule');
    if (time.reason === 'versions') return hold('versions');
    return hold('actual');
  }
  const visitIncluded = frame.actualDays.some(d => d.workDate >= frame.periodStart && d.workDate < frame.periodEndExclusive
    && (d.sourceKind === 'visit-duty' || d.sourceKind === 'visit-duty-nonwork'));
  if (visitIncluded !== (m.sourceFamily === 'visit-included')) return hold('versions');
  const worked = time.worked.seconds;
  const overtime = time.ordinaryOvertime.seconds;
  const over60 = time.monthlyOver60.seconds;
  const holiday = time.statutoryHoliday.seconds;
  const night = time.night.seconds;
  if (over60 > overtime || overtime + holiday > worked || night > worked) return hold('actual');
  const seconds = { 'ordinary-overtime': overtime - over60, over60, holiday, night } satisfies Record<Category, number>;
  if (m.statutory.some(line => line.requiredBps !== legalMinimumBps[line.category])) return hold('basis');

  const hourly = BigInt(m.hourlyYen);
  const baseUnits = hourly * BigInt(worked) * BPS;
  const selected = m.allowances.map(v => v.stackingMode === 'coexist');
  const groups = new Map<string, number[]>();
  for (const [i, v] of m.allowances.entries()) {
    if (v.stackingMode === 'coexist') {
      if (v.stackingGroup !== null) return hold('overlap');
    } else {
      if (v.stackingGroup === null) return hold('overlap');
      groups.set(v.stackingGroup, [...(groups.get(v.stackingGroup) ?? []), i]);
    }
  }
  // Display a case-local group number, never the native group digest.
  const comparisonGroups = m.allowances.map((): number | null => null);
  let groupNumber = 0;
  for (const group of groups.values()) {
    groupNumber++;
    for (const i of group) comparisonGroups[i] = groupNumber;
    const greatest = group.reduce((a, i) => {
      const v = amount(m.allowances[i].amountYen);
      return v > a ? v : a;
    }, BigInt(-1));
    const winners = group.filter(i => amount(m.allowances[i].amountYen) === greatest);
    // A tied amount is not evidence of which item can be used/credited.
    if (winners.length !== 1) return hold('overlap');
    selected[winners[0]] = true;
  }

  let requiredSum = ZERO;
  let shortfallSum = ZERO;
  let proposedSum = ZERO;
  const statutory: StatutoryLine[] = [];
  const credits = m.allowances.map(() => ZERO);
  for (const line of m.statutory) {
    const timeBase = hourly * BigInt(seconds[line.category]);
    const required = timeBase * BigInt(line.requiredBps);
    const proposed = timeBase * BigInt(line.proposedBps);
    const eligible = m.allowances.map((v, i) => selected[i] && v.creditCategory === line.category ? i : -1)
      .filter(i => i >= 0 && amount(m.allowances[i].amountYen) > ZERO);
    // No arbitrary attribution order. A later independently verified rules
    // version may support competing credits; this limited slice does not.
    if (eligible.length > 1) return hold('credit');
    const beforeCredit = positive(required - proposed);
    const cap = eligible.length ? amount(m.allowances[eligible[0]].amountYen) : ZERO;
    const applied = beforeCredit < cap ? beforeCredit : cap;
    if (eligible.length) credits[eligible[0]] = applied;
    const shortfall = beforeCredit - applied;
    requiredSum += required;
    proposedSum += proposed;
    shortfallSum += shortfall;
    statutory.push({ category: line.category, seconds: seconds[line.category],
      requiredBps: line.requiredBps, proposedBps: line.proposedBps,
      required: exact(required), proposed: exact(proposed), creditApplied: exact(applied), shortfall: exact(shortfall) });
  }

  const allowanceSum = m.allowances.reduce((sum, v, i) => selected[i] ? sum + amount(v.amountYen) : sum, ZERO);
  const grossUnits = baseUnits + proposedSum + allowanceSum;
  const funds: MonetaryView = {
    formalPayroll: false, sourceFamily: m.sourceFamily, hourlyYen: m.hourlyYen, workedSeconds: worked,
    base: exact(baseUnits), statutory, overtimeNightSeconds: time.overtimeNight.seconds,
    holidayNightSeconds: time.holidayNight.seconds,
    discretionary: m.allowances.map((v, i) => ({
      label: v.label, selected: selected[i], amount: exact(amount(v.amountYen)), creditApplied: exact(credits[i]),
      creditCategory: v.creditCategory, stackingMode: v.stackingMode, comparisonGroup: comparisonGroups[i],
    })),
    expenses: m.expenses.map(v => ({ label: v.label, amount: exact(amount(v.amountYen)) })),
    totalStatutoryRequired: exact(requiredSum), totalShortfall: exact(shortfallSum),
    totalProposedStatutory: exact(proposedSum), selectedAllowanceTotal: exact(allowanceSum),
    proposedGross: exact(grossUnits),
    expenseTotal: exact(m.expenses.reduce((sum, v) => sum + amount(v.amountYen), ZERO)),
  };
  if (m.sourceKind === 'external-confirmed') return {
    ...period, ...funds, sourceKind: m.sourceKind, status: 'internal-comparison',
    reviewState: shortfallSum > ZERO ? 'shortfall-held' : 'internal-comparison-only',
  };
  const candidate = { ...period, ...funds, sourceKind: m.sourceKind, status: 'candidate',
    reviewState: shortfallSum > ZERO ? 'shortfall-held' : 'no-shortfall-in-supported-scope' } as const;
  if (shortfallSum > ZERO || m.roundingMode !== confirmedFinalYenCeiling) return candidate;
  // All inputs are nonnegative. Never round individual days, components,
  // expenses or the shortfall. Keep the exact proposal alongside the result.
  const finalYen = (grossUnits + UNITS_PER_YEN - BigInt(1)) / UNITS_PER_YEN;
  if (finalYen > BigInt(Number.MAX_SAFE_INTEGER)) return hold('rounding');
  return { ...candidate, finalGrossYen: Number(finalYen) };
}
