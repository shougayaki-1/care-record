import 'server-only';

import { formatCanonicalPayrollCsvPreview, inspectCanonicalPayrollCsvTemplate } from './csvTemplatePreview';
import { compareFinalPayrollRows, type PayrollOutputRow } from './finalOutputRows';

type CsvParityResult =
  | Readonly<{ state: 'held'; reason: 'unmatched-rows' | 'unsupported-template' | 'formatting' }>
  | Readonly<{ state: 'checked'; kind: 'canonical_csv_preflight'; rowCount: number; encoding: 'utf-8' | 'utf-8-bom' }>;

/** Already authorized, independently sourced rows only. No file generation or data access. */
export function checkPayrollCsvParity(
  webRows: readonly PayrollOutputRow[], candidateRows: readonly PayrollOutputRow[],
  template: unknown, expectedTemplate: Readonly<{ id: string; revision: string }>,
): CsvParityResult {
  const rows = compareFinalPayrollRows(webRows, candidateRows);
  if (!rows) return { state: 'held', reason: 'unmatched-rows' };

  const layout = inspectCanonicalPayrollCsvTemplate(template);
  if (layout.status !== 'layout_checked' || layout.template.templateId !== expectedTemplate.id
    || layout.template.revision !== expectedTemplate.revision) return { state: 'held', reason: 'unsupported-template' };
  for (const row of rows) {
    if (formatCanonicalPayrollCsvPreview(layout.template, row).status !== 'preview_only') return { state: 'held', reason: 'formatting' };
  }
  // Rows, amounts and template contents never leave this server boundary.
  return { state: 'checked', kind: 'canonical_csv_preflight', rowCount: rows.length, encoding: layout.template.encoding };
}
