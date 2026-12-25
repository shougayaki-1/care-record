import { formatCanonicalPayrollCsvPreview, isSafePayrollCsvCell } from './csvTemplatePreview';

const maxHeaderBytes = 4_096;
const maxColumns = 32;
type Field = 'record_id' | 'worked_time' | 'gross_yen';
type Encoding = 'utf-8' | 'utf-8-bom';
type TimeUnit = 'seconds' | 'minutes' | 'hours';
type TimeFormat = Readonly<{ unit: TimeUnit; decimalPlaces: number }>;
type Proposal = Readonly<{ index: number; candidate: Field | null }>;
type Example = Readonly<{ exampleSeconds: 0 | 1 | 60 | 3600; exact: boolean }>;
type Rejected = Readonly<{
  status: 'held'; reason: 'invalid_header' | 'invalid_encoding' | 'too_large' | 'multiple_lines' | 'malformed_csv'
    | 'too_many_columns' | 'unsafe_heading' | 'duplicate_heading' | 'duplicate_candidate';
  columnIndex?: number;
}>;
type Result = Rejected | Readonly<{
  status: 'needs_review'; reason: 'unmapped_column' | 'missing_column' | 'missing_time_format' | 'invalid_time_format';
  encoding: Encoding; proposals: readonly Proposal[];
}> | Readonly<{
  status: 'synthetic_header_check'; encoding: Encoding; proposals: readonly Proposal[]; examples: readonly Example[];
}>;

// Exact known tags and unambiguous canonical aliases only; arbitrary template
// labels require a reviewed mapping. Hours/minutes and gross/net aren't guessed.
const aliases = new Map<string, Field>([
  ['record_id', 'record_id'], ['識別子', 'record_id'], ['worked_time', 'worked_time'], ['確定実働', 'worked_time'],
  ['gross_yen', 'gross_yen'], ['総支給額（円）', 'gross_yen'],
]);
const samples = [0, 1, 60, 3600] as const;

function held(reason: Rejected['reason'], columnIndex?: number): Rejected {
  return columnIndex === undefined ? { status: 'held', reason } : { status: 'held', reason, columnIndex };
}

function timeFormat(value: unknown): TimeFormat | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (Object.keys(value).length !== 2 || !Object.hasOwn(value, 'decimalPlaces') || !Object.hasOwn(value, 'unit')) return null;
  const { decimalPlaces, unit } = value as Record<string, unknown>;
  return (unit === 'seconds' || unit === 'minutes' || unit === 'hours') && typeof decimalPlaces === 'number'
    && Number.isInteger(decimalPlaces) && decimalPlaces >= 0 && decimalPlaces <= 9 ? { unit, decimalPlaces } : null;
}

/** Only one already bounded physical CSV line. No embedded CR/LF or relaxed quote recovery. */
function parseLine(line: string): readonly string[] | Rejected {
  const headings: string[] = [];
  let value = '';
  let state: 'initial' | 'plain' | 'quoted' | 'after-quote' = 'initial';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (state === 'quoted') {
      if (c !== '"') value += c;
      else if (line[i + 1] === '"') { value += c; i++; }
      else state = 'after-quote';
      continue;
    }
    if (c === ',') {
      headings.push(value);
      if (headings.length >= maxColumns) return held('too_many_columns');
      state = 'initial';
      value = '';
    } else if (state === 'after-quote') return held('malformed_csv', headings.length);
    else if (c === '"') {
      if (state !== 'initial') return held('malformed_csv', headings.length);
      state = 'quoted';
    } else {
      state = 'plain';
      value += c;
    }
  }
  if (state === 'quoted') return held('malformed_csv', headings.length);
  headings.push(value);
  return headings;
}

/** Inspect synthetic header bytes only. No reads, file generation, write, or template/product approval. */
export function inspectPayrollCsvHeader(bytes: unknown, explicitTime?: unknown): Result {
  if (!ArrayBuffer.isView(bytes) || !(bytes instanceof Uint8Array) || bytes.byteLength < 1) return held('invalid_header');
  if (bytes.byteLength > maxHeaderBytes) return held('too_large');

  let source: string;
  try {
    const snapshot = new Uint8Array(bytes.byteLength);
    snapshot.set(bytes);
    source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(snapshot);
  } catch {
    return held('invalid_encoding');
  }
  const encoding = source.startsWith('\uFEFF') ? 'utf-8-bom' : 'utf-8';
  if (encoding === 'utf-8-bom') source = source.slice(1);
  if (source.endsWith('\r\n')) source = source.slice(0, -2);
  else if (source.endsWith('\n')) source = source.slice(0, -1);
  if (source.length === 0) return held('invalid_header');
  if (/[\r\n]/u.test(source)) return held('multiple_lines');

  const parsed = parseLine(source);
  if ('status' in parsed) return parsed;

  const names = new Set<string>();
  const fields = new Set<Field>();
  const proposals: Proposal[] = [];
  for (const [index, heading] of parsed.entries()) {
    if (!isSafePayrollCsvCell(heading)) return held('unsafe_heading', index);
    const equivalence = heading.normalize('NFC').toLowerCase();
    if (names.has(equivalence)) return held('duplicate_heading', index);
    names.add(equivalence);
    // Do not apply normalization to infer a mapping. Keep labels as authored.
    const candidate = aliases.get(heading) ?? null;
    if (candidate && fields.has(candidate)) return held('duplicate_candidate', index);
    if (candidate) fields.add(candidate);
    proposals.push({ index, candidate });
  }
  if (proposals.some(column => column.candidate === null)) return { status: 'needs_review', reason: 'unmapped_column', encoding, proposals };
  if (fields.size !== 3) return { status: 'needs_review', reason: 'missing_column', encoding, proposals };
  if (explicitTime === undefined) return { status: 'needs_review', reason: 'missing_time_format', encoding, proposals };
  const format = timeFormat(explicitTime);
  if (!format) return { status: 'needs_review', reason: 'invalid_time_format', encoding, proposals };

  const template = { schemaVersion: 1, templateId: 'synthetic-header', revision: 'synthetic-precision-probe', format: 'csv', encoding,
    columns: proposals.map(({ index, candidate }) => ({ heading: parsed[index], source: candidate, ...(candidate === 'worked_time' ? format : {}) })) };
  const examples = samples.map(exampleSeconds => ({ exampleSeconds,
    exact: formatCanonicalPayrollCsvPreview(template, { id: 'synthetic-row', workedSeconds: exampleSeconds, grossYen: 0 }).status === 'preview_only',
  }));
  return { status: 'synthetic_header_check', encoding, proposals, examples };
}
