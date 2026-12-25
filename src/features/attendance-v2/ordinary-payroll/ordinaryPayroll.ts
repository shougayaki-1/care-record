import { z } from 'zod';
import { computeGrossPayDraft } from '../gross-pay/grossPayComponents';
import { formatCanonicalPayrollCsvPreview } from '../payroll-export/csvTemplatePreview';

type Held = Readonly<{ state: 'held' }>;
type Amount = Readonly<{ state: 'calculated'; confirmedWorkedSeconds: number; hourlyYen: number; grossYen: number }>;
export function computeOrdinaryHourlyLine(total: number, rate: number): Held | Amount {
  if (!Number.isSafeInteger(total) || total <= 0 || total > 31 * 86400 ||
    !Number.isSafeInteger(rate) || rate < 1 || rate > 1000000) return { state: 'held' };
  const source = 'verified-attendance';
  const draft = computeGrossPayDraft({ snapshotVersion: source, rounding: 'none', lines: [{
    id: 'ordinary-base-pay', component: 'ordinary-hourly', snapshotVersion: source,
    source: { ref: 'confirmed-attendance', version: source },
    kind: 'calculated', quantity: { unit: 'second', value: total },
    rate: { ref: 'ordinary-hourly-rate', version: 'verified-rate', unit: 'hour', yen: String(rate) },
  }] });
  if (draft.status !== 'draft' || draft.exactTotalYen.denominator !== '1') return { state: 'held' };
  const yen = Number(draft.exactTotalYen.numerator);
  return Number.isSafeInteger(yen) && yen > 0
    ? { state: 'calculated', confirmedWorkedSeconds: total, hourlyYen: rate, grossYen: yen }
    : { state: 'held' };
}

export const ORDINARY_PAYROLL_TEMPLATE_REVISION = 'ordinary-payroll-seconds-v1';
const template = {
  schemaVersion: 1, templateId: 'ordinary-payroll', revision: ORDINARY_PAYROLL_TEMPLATE_REVISION, format: 'csv', encoding: 'utf-8',
  columns: [
    { heading: 'record_id', source: 'record_id' },
    { heading: 'worked_seconds', source: 'worked_time', unit: 'seconds', decimalPlaces: 0 },
    { heading: 'gross_yen', source: 'gross_yen' },
  ],
};
export function renderIssuedOrdinaryPayrollCsv(input: unknown) {
  const parsed = z.strictObject({ recordId: z.uuid(), confirmedWorkedSeconds: z.number().int().positive().max(31 * 86400),
    grossYen: z.number().int().positive().max(744000000), templateRevision: z.literal(ORDINARY_PAYROLL_TEMPLATE_REVISION) }).safeParse(input);
  if (!parsed.success) return null;
  const { recordId, confirmedWorkedSeconds, grossYen } = parsed.data;
  const formatted = formatCanonicalPayrollCsvPreview(template, { id: recordId, workedSeconds: confirmedWorkedSeconds, grossYen });
  return formatted.status === 'preview_only' ? formatted.headings.join(',') + '\r\n' + formatted.cells.join(',') + '\r\n' : null;
}
