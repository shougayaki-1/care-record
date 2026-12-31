import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { calculateOrdinaryCandidate } from '../ordinary-calculation/calculateOrdinaryCandidate';
import { confirmedFinalYenCeiling } from '../payroll-policy/amountRounding';
import { formatCanonicalPayrollCsvPreview } from '../payroll-export/csvTemplatePreview';
import { calculateOrdinaryPayrollCandidate, type ExactYen } from './calculateOrdinaryPayrollCandidate';
import { readyPayrollCandidateSchema } from './ordinaryPayrollCandidateReader';

const pin = z.string().length(64).regex(/^[a-f0-9]{64}$/u);
const nonnegative = z.number().int().nonnegative();
const units = z.string().max(20).regex(/^(?:0|[1-9][0-9]*)$/u);
const exportSummary = z.strictObject({
  documentKind: z.literal('ordinary-calculation-nonpayment-v2'),
  sealVersion: z.number().int().positive(), overtimeSeconds: nonnegative.max(31 * 86400),
});
export type VerificationReceipt = Readonly<z.infer<typeof exportSummary> & { recordId: string }>;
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

const output = z.strictObject({
  status: z.literal('retrieved'), caseId: z.uuid(), actionPin: pin,
  document: z.discriminatedUnion('documentKind', [
    exportSummary.extend({ recordId: z.uuid(), workedSeconds: nonnegative, grossYen: nonnegative }),
    z.strictObject({
      documentKind: z.literal('ordinary-calculation-nonpayment-v1'),
      recordId: z.uuid(), workedSeconds: nonnegative, grossYen: nonnegative,
    }),
    z.strictObject({
      documentKind: z.literal('ordinary-adjustment-nonpayment-v1'),
      priorRecordId: z.uuid(), revisedRecordId: z.uuid(),
      workedSecondsDifference: z.number().int().min(-31 * 86400).max(31 * 86400), grossYenDifference: z.number().int(),
    }),
  ]),
});

// Keep the v1 string interface for callers that need only the CSV bytes.
export function verificationCsv(card: VerificationCard, raw: unknown) {
  return verificationDownload(card, raw)?.csv ?? null;
}

// Only fixed ASCII markers, UUIDs, and checked decimal integers enter the file.
// Never export names, item labels, internal approvals, or a second gross row.
// Both workflows use the same native writer and column contract. Keep the
// minimum checked inputs explicit so a statement never has to masquerade as
// an ordinary hourly calculation.
type DownloadBinding = Pick<VerificationCard, 'stage' | 'progress' | 'kind' | 'pin' | 'outputPin' | 'outputSummary'> & {
  candidate: { frame: Pick<VerificationCard['candidate']['frame'], 'caseId' | 'sealVersion'> };
  amount: Pick<VerificationCard['amount'], 'workedSeconds' | 'grossYen' | 'dailySeconds' | 'additionalWeeklySeconds' | 'over60Seconds'>;
};
export function verificationDownload(card: DownloadBinding, raw: unknown):
  Readonly<{ csv: string; receipt?: VerificationReceipt }> | null {
  const checked = output.safeParse(raw);
  if (!checked.success || card.stage !== 'retrieve' || card.progress !== 'pending'
    || checked.data.actionPin !== card.pin || checked.data.caseId !== card.candidate.frame.caseId) return null;
  const item = checked.data.document;
  if (!!card.outputSummary !== (item.documentKind === 'ordinary-calculation-nonpayment-v2')) return null;
  if (item.documentKind === 'ordinary-adjustment-nonpayment-v1') {
    if (card.kind !== 'adjustment' || item.priorRecordId === item.revisedRecordId) return null;
    const cells = [item.documentKind,item.priorRecordId,item.revisedRecordId,item.workedSecondsDifference,item.grossYenDifference];
    return boundRow(card, 'document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference', cells);
  }
  if (card.kind === 'adjustment' || item.workedSeconds !== card.amount.workedSeconds
    || item.grossYen !== card.amount.grossYen) return null;
  if (item.documentKind === 'ordinary-calculation-nonpayment-v2') {
    const { documentKind, recordId, sealVersion, workedSeconds, overtimeSeconds, grossYen } = item;
    if (card.outputSummary?.documentKind !== documentKind
      || sealVersion !== card.outputSummary.sealVersion || sealVersion !== card.candidate.frame.sealVersion
      || overtimeSeconds !== card.outputSummary.overtimeSeconds
      || overtimeSeconds !== card.amount.dailySeconds + card.amount.additionalWeeklySeconds
      || overtimeSeconds > workedSeconds || overtimeSeconds < card.amount.over60Seconds) return null;
    return boundRow(card, 'document_kind,record_id,seal_version,worked_seconds,overtime_seconds,gross_yen',
      [documentKind, recordId, sealVersion, workedSeconds, overtimeSeconds, grossYen],
      { documentKind, recordId, sealVersion, overtimeSeconds });
  }
  const row = formatCanonicalPayrollCsvPreview({
    schemaVersion: 1, templateId: 'ordinary-calculation', revision: item.documentKind, format: 'csv', encoding: 'utf-8',
    columns: [
      { heading: 'record_id', source: 'record_id' },
      { heading: 'worked_seconds', source: 'worked_time', unit: 'seconds', decimalPlaces: 0 },
      { heading: 'gross_yen', source: 'gross_yen' },
    ],
  }, { id: item.recordId, workedSeconds: item.workedSeconds, grossYen: item.grossYen });
  if (row.status !== 'preview_only') return null;
  return boundRow(card, ['document_kind', ...row.headings].join(','), [item.documentKind, ...row.cells]);
}

// Same ordered ASCII cells as private.attendance_v2_verification_output.
// The server checks the issued row against the live card both before and
// after the audited retrieval, without exposing prior amounts on the card.
function boundRow(card: Pick<VerificationCard, 'outputPin'>, heading: string, cells: readonly (string | number)[], receipt?: VerificationReceipt) {
  const row = cells.join(',');
  if (createHash('sha256').update(row).digest('hex') !== card.outputPin) return null;
  const csv = heading + '\r\n' + row + '\r\n';
  return receipt ? { csv, receipt } : { csv };
}
