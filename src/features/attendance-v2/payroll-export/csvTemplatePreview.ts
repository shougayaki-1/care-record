// #305: canonical CSV template preview, not file generation or a formal output decision.
// The caller must separately prove the actual template, authorization and finalized version.
type Encoding = 'utf-8' | 'utf-8-bom';
type TimeUnit = 'seconds' | 'minutes' | 'hours';
type Column = Readonly<{ heading: string }> & (
  | Readonly<{ source: 'record_id' | 'gross_yen' }>
  | Readonly<{ source: 'worked_time'; unit: TimeUnit; decimalPlaces: number }>
);
type Template = Readonly<{
  schemaVersion: 1;
  templateId: string;
  revision: string;
  format: 'csv';
  encoding: Encoding;
  columns: readonly Column[];
}>;
type HoldReason =
  | 'invalid_template' | 'unsupported_format' | 'unsupported_encoding' | 'unsupported_column'
  | 'invalid_column' | 'duplicate_column' | 'incomplete_columns'
  | 'invalid_preview_row' | 'inexact_time';
type Held = Readonly<{ status: 'held'; reason: HoldReason; columnIndex?: number }>;
type LayoutResult = Held | Readonly<{ status: 'layout_checked'; template: Template }>;
type PreviewResult = Held | Readonly<{
  status: 'preview_only';
  templateId: string;
  revision: string;
  encoding: Encoding;
  headings: readonly string[];
  cells: readonly string[];
}>;

const hold = (reason: HoldReason, columnIndex?: number): Held =>
  columnIndex === undefined ? { status: 'held', reason } : { status: 'held', reason, columnIndex };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function wellFormedUnicode(value: string): boolean {
  // The iterator treats a valid surrogate pair as one code point. A surrogate remaining as a
  // code point would be converted to the replacement character by UTF-8 instead of round-tripping.
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (character.length === 1 && 0xd800 <= code && code <= 0xdfff) return false;
  }
  return true;
}

function hasUnsupportedTextCodePoint(value: string): boolean {
  return Array.from(value).some(character => {
    const code = character.charCodeAt(0);
    return code < 0x20 || (0x7f <= code && code <= 0x9f) || code === 0x00ad || code === 0x061c
      || code === 0x180e || (0x200b <= code && code <= 0x200f)
      || (0x2028 <= code && code <= 0x202e) || (0x2060 <= code && code <= 0x206f) || code === 0xfeff;
  });
}

export function isSafePayrollCsvCell(value: unknown): value is string {
  // Keep value and spelling exact; reject unsupported text rather than prepend a character that
  // would change the payroll import. Only one physical line per cell is supported by this slice.
  return typeof value === 'string' && value.length <= 200 && value === value.trim() && value.length > 0
    && !/^[=+\-@＝＋－＠]/u.test(value) && wellFormedUnicode(value) && !hasUnsupportedTextCodePoint(value);
}

function token(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 200 && wellFormedUnicode(value);
}

function parseColumn(input: unknown, index: number): Column | Held {
  if (!record(input) || !isSafePayrollCsvCell(input.heading)) return hold('invalid_column', index);
  const { source, heading } = input;
  if (source === 'record_id' || source === 'gross_yen') {
    return exactKeys(input, ['source', 'heading']) ? { heading, source } : hold('invalid_column', index);
  }
  if (source !== 'worked_time') return hold('unsupported_column', index);
  const { unit, decimalPlaces } = input;
  if (!exactKeys(input, ['source', 'heading', 'unit', 'decimalPlaces'])
    || (unit !== 'seconds' && unit !== 'minutes' && unit !== 'hours')
    || typeof decimalPlaces !== 'number' || !Number.isInteger(decimalPlaces)
    || decimalPlaces < 0 || decimalPlaces > 9) return hold('invalid_column', index);
  return { heading, source, unit, decimalPlaces };
}

export function inspectCanonicalPayrollCsvTemplate(input: unknown): LayoutResult {
  if (!record(input)) return hold('invalid_template');
  const { format, encoding, templateId, revision } = input;
  if (format !== 'csv') return hold('unsupported_format');
  if (encoding !== 'utf-8' && encoding !== 'utf-8-bom') return hold('unsupported_encoding');
  if (!exactKeys(input, ['schemaVersion', 'templateId', 'revision', 'format', 'encoding', 'columns'])
    || input.schemaVersion !== 1 || !token(templateId) || !token(revision)
    || !Array.isArray(input.columns) || input.columns.length > 32) return hold('invalid_template');

  const headings = new Set<string>();
  const sources = new Set<Column['source']>();
  const columns: Column[] = [];
  for (const [index, value] of input.columns.entries()) {
    const parsed = parseColumn(value, index);
    if ('status' in parsed) return parsed;
    const equivalentHeading = parsed.heading.normalize('NFC').toLowerCase();
    if (headings.has(equivalentHeading) || sources.has(parsed.source)) return hold('duplicate_column', index);
    headings.add(equivalentHeading);
    sources.add(parsed.source);
    columns.push(parsed);
  }
  if (sources.size !== 3) return hold('incomplete_columns');
  return { status: 'layout_checked', template: { schemaVersion: 1, templateId, revision, format, encoding, columns } };
}

const secondsPerUnit = { seconds: 1, minutes: 60, hours: 3600 } as const;

// Shared by the authorized read-only comparison and the configured CSV
// template. A cell that would discard precision must stay unavailable.
export function exactPayrollCsvTime(seconds: number, unit: TimeUnit, places: number): string | null {
  if (!Number.isSafeInteger(seconds) || seconds < 0 || !Number.isInteger(places) || places < 0 || places > 9
    || (unit !== 'seconds' && unit !== 'minutes' && unit !== 'hours')) return null;
  const scaled = BigInt(seconds) * (BigInt(10) ** BigInt(places));
  const divisor = BigInt(secondsPerUnit[unit]);
  if (scaled % divisor !== BigInt(0)) return null;
  const digits = (scaled / divisor).toString().padStart(places + 1, '0');
  return places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
}

// One preview fixture only: no file bytes, workbook, MCP call, personnel data lookup or exports.
export function formatCanonicalPayrollCsvPreview(templateInput: unknown, row: unknown): PreviewResult {
  const layout = inspectCanonicalPayrollCsvTemplate(templateInput);
  if (layout.status === 'held') return layout;
  if (!record(row) || !exactKeys(row, ['id', 'workedSeconds', 'grossYen'])
    || !isSafePayrollCsvCell(row.id)
    || typeof row.workedSeconds !== 'number' || !Number.isSafeInteger(row.workedSeconds) || row.workedSeconds < 0
    || typeof row.grossYen !== 'number' || !Number.isSafeInteger(row.grossYen)) return hold('invalid_preview_row');

  const { template } = layout;
  const cells: string[] = [];
  for (const [index, column] of template.columns.entries()) {
    if (column.source === 'record_id') cells.push(row.id);
    else if (column.source === 'gross_yen') cells.push(String(row.grossYen));
    else if (column.source === 'worked_time') {
      const value = exactPayrollCsvTime(row.workedSeconds, column.unit, column.decimalPlaces);
      if (value === null) return hold('inexact_time', index);
      cells.push(value);
    }
  }

  return {
    status: 'preview_only', templateId: template.templateId, revision: template.revision, encoding: template.encoding,
    headings: template.columns.map(column => column.heading), cells,
  };
}
