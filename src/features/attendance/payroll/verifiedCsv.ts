import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { formatCanonicalPayrollCsvPreview } from '@/features/attendance-v2/payroll-export/csvTemplatePreview';

const pin = z.string().length(64).regex(/^[a-f0-9]{64}$/u);
const nonnegative = z.number().int().nonnegative();
export const exportSummary = z.strictObject({
  documentKind: z.literal('ordinary-calculation-nonpayment-v2'),
  sealVersion: z.number().int().positive(), overtimeSeconds: nonnegative.max(31 * 86400),
});
export type VerificationReceipt = Readonly<z.infer<typeof exportSummary> & { recordId: string }>;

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

// Only fixed ASCII markers, UUIDs, and checked decimal integers enter the file.
// Never export names, item labels, internal approvals, or a second gross row.
// Both workflows use the same native writer and column contract. Keep the
// minimum checked inputs explicit so a statement never has to masquerade as
// an ordinary hourly calculation.
type DownloadBinding = {
  stage: string; progress: string; kind: string; pin: string; outputPin: string | null;
  outputSummary?: z.infer<typeof exportSummary>;
  candidate: { frame: { caseId: string; sealVersion: number } };
  amount: { workedSeconds: number; grossYen: number; dailySeconds: number; additionalWeeklySeconds: number; over60Seconds: number };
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
function boundRow(card: Pick<DownloadBinding, 'outputPin'>, heading: string, cells: readonly (string | number)[], receipt?: VerificationReceipt) {
  const row = cells.join(',');
  if (createHash('sha256').update(row).digest('hex') !== card.outputPin) return null;
  const csv = heading + '\r\n' + row + '\r\n';
  return receipt ? { csv, receipt } : { csv };
}

const issuedFile = z.strictObject({
  status: z.literal('download'), statementId: z.uuid(), recordId: z.uuid(),
  pin, outputPin: pin, sealVersion: z.int().positive(),
  document: z.object({
    documentKind: z.enum(['ordinary-calculation-nonpayment-v2', 'ordinary-calculation-nonpayment-v1', 'ordinary-adjustment-nonpayment-v1']),
  }).passthrough(),
  amount: z.strictObject({
    grossYen: nonnegative, workedSeconds: nonnegative, dailySeconds: nonnegative,
    additionalWeeklySeconds: nonnegative, over60Seconds: nonnegative,
  }),
});

/** A transport response without the issued row's hash and exact statement id
 * is not a download. The application must re-read its issuance history. */
export function decodePayrollFile(expectedStatement: string, raw: unknown) {
  const parsed = issuedFile.safeParse(raw);
  if (!parsed.success || parsed.data.statementId !== expectedStatement) return null;
  const { statementId, recordId, document, amount, outputPin, sealVersion, pin: actionPin } = parsed.data;
  const adjustment = document.documentKind === 'ordinary-adjustment-nonpayment-v1';
  if ((adjustment ? document.revisedRecordId : document.recordId) !== recordId) return null;
  const verified = verificationDownload({
    stage: 'retrieve', progress: 'pending', kind: adjustment ? 'adjustment' : 'initial',
    pin: actionPin, outputPin, amount,
    outputSummary: document.documentKind === 'ordinary-calculation-nonpayment-v2' ? {
      documentKind: document.documentKind, sealVersion, overtimeSeconds: amount.dailySeconds + amount.additionalWeeklySeconds,
    } : undefined,
    candidate: { frame: { caseId: statementId, sealVersion } },
  }, { status: 'retrieved', caseId: statementId, actionPin, document });
  return verified && { status: 'download' as const, csv: verified.csv, recordId };
}
