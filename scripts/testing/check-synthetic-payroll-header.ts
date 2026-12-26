// Offline synthetic fixtures only. Never read payroll rows, persist a template or authorize an export.
import { inspectPayrollCsvHeader } from '../../src/features/attendance-v2/payroll-export/inspectPayrollCsvHeader';
import { formatCanonicalPayrollCsvPreview } from '../../src/features/attendance-v2/payroll-export/csvTemplatePreview';

const fields = ['record_id', 'worked_time', 'gross_yen'];
const unitSeconds = { seconds: 1, minutes: 60, hours: 3600 } as const;
const examples = [1, 30, 60, 7200, 28830];

function report(code: number, result: object) {
  process.exitCode = code;
  process.stdout.write(JSON.stringify(result) + '\n');
}

async function readHeader() {
  const buffer = Buffer.alloc(4097);
  let offset = 0;
  for await (const chunk of process.stdin) {
    if (offset + chunk.length >= buffer.length) return buffer;
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  return buffer.subarray(0, offset);
}

// Adjacent display ticks only. No rounding policy, converted payroll value or inferred precision.
function gaps(seconds: number, divisor: number, places: number) {
  const scale = BigInt(10) ** BigInt(places);
  const remainder = (BigInt(seconds) * scale) % BigInt(divisor);
  const decimal = (ticks: bigint) => {
    const digits = ticks.toString().padStart(places + 1, '0');
    return places ? digits.slice(0, -places) + '.' + digits.slice(-places) : digits;
  };
  return { lowerBySeconds: decimal(remainder), higherBySeconds: decimal(BigInt(divisor) - remainder) };
}

async function main() {
  const args = process.argv.slice(2);
  const [encoding, order, unit, precision] = args;
  const expected = order?.split(',');
  if (args.length !== 4 || (encoding !== 'utf-8' && encoding !== 'utf-8-bom')
    || expected.length !== fields.length || !fields.every(field => expected.includes(field))
    || (unit !== 'seconds' && unit !== 'minutes' && unit !== 'hours') || !/^[0-9]$/.test(precision)
    || process.stdin.isTTY) return report(2, { status: 'held', reason: 'invalid_arguments_or_missing_pipe' });

  const time = { unit, decimalPlaces: Number(precision) };
  const result = inspectPayrollCsvHeader(await readHeader(), time);
  if (result.status === 'held') return report(2, result);
  const missing = fields.filter(field => !result.proposals.some(p => p.candidate === field));
  const columns = result.proposals.map(({ index, candidate }) => ({
    index, expected: expected[index] ?? null, candidate, matches: candidate !== null && candidate === expected[index],
  }));
  const layout = { encodingMatches: result.encoding === encoding, columns, missing };
  if (result.status === 'needs_review') return report(1, { status: 'needs_review', reason: result.reason, ...layout });

  const template = {
    schemaVersion: 1, templateId: 'synthetic', revision: 'fixture', format: 'csv', encoding: result.encoding,
    columns: result.proposals.map(({ candidate }) => ({
      heading: candidate, source: candidate, ...(candidate === 'worked_time' ? time : {}),
    })),
  };
  const precisionChecks = examples.map(seconds => {
    const check = formatCanonicalPayrollCsvPreview(template, { id: 'fixture', workedSeconds: seconds, grossYen: 0 });
    if (check.status === 'preview_only') return { seconds, exact: true };
    if (check.reason !== 'inexact_time') throw Error('unexpected_template');
    return { seconds, exact: false, ...gaps(seconds, unitSeconds[unit], time.decimalPlaces) };
  });
  const match = layout.encodingMatches && columns.every(c => c.matches) && precisionChecks.every(c => c.exact);
  report(match ? 0 : 1, { status: match ? 'synthetic_match' : 'needs_review', ...layout, precisionChecks });
}

main().catch(() => report(2, { status: 'held', reason: 'check_failed' }));
