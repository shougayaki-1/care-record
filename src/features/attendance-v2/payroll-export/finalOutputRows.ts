/** Canonical, already-authorized rows. Does not fetch, authorize, round or produce a file. */
export type PayrollOutputRow = Readonly<{
  id: string;
  workedSeconds: number;
  grossYen: number;
  source: 'final' | 'estimate' | 'planned';
}>;

type ComparedRow = Omit<PayrollOutputRow, 'source'>;

function canonicalMap(rows: readonly PayrollOutputRow[]): Map<string, ComparedRow> | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const result = new Map<string, ComparedRow>();
  for (const row of rows) {
    if (!row) return null;
    const { id, workedSeconds, grossYen, source } = row;
    if (source !== 'final' || typeof id !== 'string' || !id.trim() || result.has(id) ||
        !Number.isSafeInteger(workedSeconds) || workedSeconds < 0 || !Number.isSafeInteger(grossYen)) return null;
    result.set(id, { id, workedSeconds, grossYen });
  }
  return result;
}

/** Check the independently obtained Web rows before requesting any output candidate. */
export function hasCanonicalFinalPayrollRows(rows: readonly PayrollOutputRow[]): boolean {
  return canonicalMap(rows) !== null;
}

/** Compare complete Web and output sets by canonical ID, before any formatting. */
export function compareFinalPayrollRows(
  webRows: readonly PayrollOutputRow[],
  outputRows: readonly PayrollOutputRow[],
): readonly ComparedRow[] | null {
  const web = canonicalMap(webRows);
  const output = canonicalMap(outputRows);
  if (!web || !output || web.size !== output.size) return null;
  for (const [id, row] of web) {
    const compared = output.get(id);
    if (!compared || row.workedSeconds !== compared.workedSeconds || row.grossYen !== compared.grossYen) return null;
  }
  return [...output.values()];
}
