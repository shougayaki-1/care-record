import 'server-only';
import { z } from 'zod';
import { calculateOrdinaryCandidate } from '../ordinary-calculation/calculateOrdinaryCandidate';
import { confirmedFinalYenCeiling } from '../payroll-policy/amountRounding';
import { exportSummary, verificationDownload } from '@/features/attendance/payroll/verifiedCsv';
export { verificationDownload, type VerificationReceipt } from '@/features/attendance/payroll/verifiedCsv';
import { calculateOrdinaryPayrollCandidate, type ExactYen } from './calculateOrdinaryPayrollCandidate';
import { readyPayrollCandidateSchema } from './ordinaryPayrollCandidateReader';

const pin = z.string().length(64).regex(/^[a-f0-9]{64}$/u);
const nonnegative = z.number().int().nonnegative();
const units = z.string().max(20).regex(/^(?:0|[1-9][0-9]*)$/u);
const parts = {
  workedSeconds: nonnegative, dailySeconds: nonnegative, additionalWeeklySeconds: nonnegative, over60Seconds: nonnegative,
  holidaySeconds: nonnegative, nightSeconds: nonnegative, overtimeNightSeconds: nonnegative, holidayNightSeconds: nonnegative,
  baseUnits: units,
  statutory: z.array(z.strictObject({ requiredUnits: units, proposedUnits: units, creditedUnits: units })).length(4),
  selected: z.array(z.boolean()).max(99), allowanceYen: nonnegative, expenseYen: nonnegative, grossYen: nonnegative,
};
const breakdown = z.discriminatedUnion('version', [
  z.strictObject({ ...parts, version: z.literal('ordinary-second-bps-v1') }),
  z.strictObject({
    ...parts, version: z.literal('ordinary-final-ceiling-v1'), grossUnits: units, roundingPin: pin,
  }),
]);
const previousAmounts = { workedSeconds: nonnegative, grossYen: nonnegative };
const previousResult = z.union([
  z.strictObject({ ...previousAmounts, adjacentDays: z.array(z.iso.date()).min(1).max(52) }),
  z.strictObject({ ...previousAmounts, changedDay: z.iso.date() }),
  z.strictObject({ ...previousAmounts, changedDays: z.array(z.iso.date()).min(2).max(31) }),
]);
export const verificationCard = z.strictObject({
  status: z.literal('ready'), stage: z.enum(['review','finalize','release','issue','retrieve']),
  progress: z.enum(['waiting','pending','completed']), kind: z.enum(['initial','replacement','adjustment']),
  previous: previousResult.nullable(),
  deadline: z.iso.datetime({ offset: true }), pin, outputPin: pin.nullable(),
  outputSummary: exportSummary.optional(),
  proofActionId: z.uuid().nullable(), reviewId: z.uuid().nullable(),
  canReauthenticateWithPassword: z.boolean(), candidate: readyPayrollCandidateSchema, amount: breakdown,
}).refine(card => {
  const decision = card.stage !== 'issue' && card.stage !== 'retrieve';
  const proof = decision && card.progress === 'pending';
  if (proof !== !!card.proofActionId || proof !== !!card.reviewId || (!proof && card.canReauthenticateWithPassword)
    || (proof && card.proofActionId === card.reviewId) || (card.stage === 'retrieve' && card.progress === 'completed')
    || (card.stage === 'review' && card.progress === 'waiting')) return false;
  if ((decision && card.kind !== 'initial') !== !!card.previous) return false;
  if ((card.stage === 'retrieve' && card.progress === 'pending') !== !!card.outputPin) return false;
  const money = card.candidate.money;
  if (money.roundingMode === confirmedFinalYenCeiling) {
    if (card.amount.version !== 'ordinary-final-ceiling-v1' || money.roundingPin !== card.amount.roundingPin
      || (card.kind !== 'adjustment' && !card.outputSummary)) return false;
  } else if (card.amount.version !== 'ordinary-second-bps-v1') return false;
  if (card.outputSummary && (card.kind === 'adjustment'
    || card.outputSummary.sealVersion !== card.candidate.frame.sealVersion
    || card.outputSummary.overtimeSeconds !== card.amount.dailySeconds + card.amount.additionalWeeklySeconds)) return false;
  const { periodStart, periodEndExclusive } = card.candidate.frame;
  if (card.previous && 'adjacentDays' in card.previous) {
    const { actualDays, window } = card.candidate.frame;
    const days = card.previous.adjacentDays;
    if (!days.every((day, i) => {
      const start = Date.parse(day + 'T00:00:00+09:00') / 1000;
      return (day < periodStart || day >= periodEndExclusive) && (i === 0 || day > days[i - 1])
        && start >= window.startSecond && start + 86400 <= window.endSecond
        && actualDays.some(d => d.workDate === day);
    })) return false;
  } else if (card.previous) {
    const days = 'changedDays' in card.previous ? card.previous.changedDays : [card.previous.changedDay];
    if (!days.every((day, i) => day >= periodStart && day < periodEndExclusive
      && day.startsWith(periodStart.slice(0, 7)) && (i === 0 || day > days[i - 1]))) return false;
  }
  return Date.parse(card.deadline) <= Date.parse(card.candidate.expiresAt);
});
export type VerificationCard = z.infer<typeof verificationCard>;
type CorrectionDates = { changedDay: string } | { changedDays: readonly string[] } | { adjacentDays: readonly string[] };
export type PayrollVerificationView = Readonly<Pick<VerificationCard,
  'stage' | 'progress' | 'kind' | 'canReauthenticateWithPassword' | 'outputSummary'> & {
  sealVersion: number;
  correction: (CorrectionDates & { secondsDifference: number; yenDifference: number }) | null;
}>;

// Convert the existing exact ratios back to the native integer units. Never
// compare rounded currency or floating-point durations. A fraction is allowed
// in a component, but no implicit final rounding rule is available.
function rawUnits(value: ExactYen) {
  const n = BigInt(value.numeratorYen) * BigInt(36_000_000);
  const d = BigInt(value.denominator);
  return n % d === BigInt(0) ? (n / d).toString() : null;
}
function wholeYen(value: ExactYen) {
  if (value.denominator !== '1') return null;
  const yen = Number(value.numeratorYen);
  return Number.isSafeInteger(yen) ? yen : null;
}

/** Independent agreement with both existing kernels is mandatory before
 * presenting a stage. Neither web result is submitted to the native writer. */
export function verifiedCalculation(card: VerificationCard) {
  const { frame, money } = card.candidate;
  const time = calculateOrdinaryCandidate(frame);
  const view = calculateOrdinaryPayrollCandidate(frame, money);
  if (time.status !== 'candidate' || view.status !== 'candidate'
    || view.reviewState !== 'no-shortfall-in-supported-scope') return null;
  const comparison = breakdown.safeParse({
    workedSeconds: view.workedSeconds, dailySeconds: time.daily.seconds,
    additionalWeeklySeconds: time.additionalWeekly.seconds, over60Seconds: time.monthlyOver60.seconds,
    holidaySeconds: time.statutoryHoliday.seconds, nightSeconds: time.night.seconds,
    overtimeNightSeconds: view.overtimeNightSeconds, holidayNightSeconds: view.holidayNightSeconds,
    baseUnits: rawUnits(view.base), statutory: view.statutory.map(s => ({
      requiredUnits: rawUnits(s.required), proposedUnits: rawUnits(s.proposed), creditedUnits: rawUnits(s.creditApplied),
    })),
    selected: view.discretionary.map(item => item.selected),
    allowanceYen: wholeYen(view.selectedAllowanceTotal), expenseYen: wholeYen(view.expenseTotal),
    // The raw units, policy and terminal amount must agree independently.
    // A signed difference uses both final amounts, with no second ceiling.
    ...(money.roundingMode === confirmedFinalYenCeiling ? {
      version: 'ordinary-final-ceiling-v1', grossUnits: rawUnits(view.proposedGross),
      roundingPin: money.roundingPin, grossYen: view.finalGrossYen,
    } : { version: 'ordinary-second-bps-v1', grossYen: wholeYen(view.proposedGross) }),
  });
  if (!comparison.success || JSON.stringify(card.amount) !== JSON.stringify(comparison.data)) return null;
  const previous = card.previous;
  const action: PayrollVerificationView = {
    stage: card.stage, progress: card.progress, kind: card.kind, sealVersion: frame.sealVersion,
    canReauthenticateWithPassword: card.canReauthenticateWithPassword,
    ...(card.outputSummary && { outputSummary: card.outputSummary }),
    correction: previous && {
      ...('adjacentDays' in previous ? { adjacentDays: previous.adjacentDays }
        : 'changedDays' in previous ? { changedDays: previous.changedDays } : { changedDay: previous.changedDay }),
      secondsDifference: view.workedSeconds - previous.workedSeconds,
      yenDifference: card.amount.grossYen - previous.grossYen,
    },
  };
  return { view, action };
}

// Keep the v1 string interface for callers that need only the CSV bytes.
export function verificationCsv(card: VerificationCard, raw: unknown) {
  return verificationDownload(card, raw)?.csv ?? null;
}
