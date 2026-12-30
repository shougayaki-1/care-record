import { computeGrossPayDraft, type GrossPayComponentInput } from '../gross-pay/grossPayComponents';
import { selectFixedPremiums } from '../premium-overlap/selectFixedPremiums';
import { formatCanonicalPayrollCsvPreview } from '../payroll-export/csvTemplatePreview';

// Published synthetic examples only. No business record, timecard, or payable result is accepted.
const amounts = new Intl.NumberFormat('ja-JP');
export function displayYen(value: number | string | null): string {
  return value === null ? '未確認' : `${amounts.format(BigInt(value))}円`;
}

const snapshotVersion = 'v1';
const source = (ref: string, version: string) => ({ ref, version });
const x10: readonly GrossPayComponentInput[] = [
  { id: '01', component: '基本給', kind: 'calculated', snapshotVersion, source: source('月給の対象月', 'v1'),
    quantity: { unit: 'month', value: 1 }, rate: { ...source('月給単価', 'v7'), unit: 'month', yen: '220000' } },
  { id: '02', component: '資格手当', kind: 'supplied', snapshotVersion, source: source('入力済みの資格手当', 'v3'), amountYen: '10000' },
  { id: '03', component: '訪問手当', kind: 'calculated', snapshotVersion, source: source('訪問件数', 'v1'),
    quantity: { unit: 'visit', value: 85 }, rate: { ...source('訪問単価', 'v7'), unit: 'visit', yen: '200' } },
  { id: '04', component: '時間外の支給項目', kind: 'supplied', snapshotVersion, source: source('入力済みの時間外額', 'v3'), amountYen: '18750' },
  { id: '05', component: '夜勤手当', kind: 'calculated', snapshotVersion, source: source('夜勤回数', 'v1'),
    quantity: { unit: 'shift', value: 4 }, rate: { ...source('夜勤単価', 'v7'), unit: 'shift', yen: '8000' } },
  { id: '06', component: '交通費（賃金扱いの例）', kind: 'supplied', snapshotVersion, source: source('入力済みの交通費', 'v3'), amountYen: '8400' },
];
const unitLabels = { month: 'か月', visit: '件', shift: '回', day: '日', second: '秒' } as const;
const showExact = ({ numerator, denominator }: { numerator: string; denominator: string }) =>
  denominator === '1' ? displayYen(numerator) : `${numerator}/${denominator}円`;

export function readX10Example() {
  const result = computeGrossPayDraft({ snapshotVersion, lines: x10, rounding: 'none' });
  if (result.status !== 'draft') return null;
  return {
    total: showExact(result.exactTotalYen), snapshot: result.snapshotVersion,
    lines: result.lines.map(line => ({
      id: line.id, label: line.component, amount: showExact(line.exactYen),
      origin: line.kind === 'calculated' ? '単価から算定' : '提供額',
      evidence: `${line.source.ref}（${line.source.version}）`,
      basis: line.kind === 'calculated'
        ? `${line.quantity.value}${unitLabels[line.quantity.unit]} × ${displayYen(line.rate.yen)}（${line.rate.ref} ${line.rate.version}）`
        : '単価からの再計算はしていません。',
    })),
  };
}

// X11 and the mileage example are separate from X10 and from each other.
export function readExtraExample() {
  const candidates = [
    { id: 'a', label: '手当A', syntheticYen: 100 },
    { id: 'b', label: '手当B', syntheticYen: 200 },
    { id: 'c', label: '手当C', syntheticYen: 300 },
  ];
  const result = selectFixedPremiums(candidates, new Map([['a', '同一グループ'], ['b', '同一グループ']]));
  if (result.status !== 'selected') return null;
  return { total: result.syntheticFixedExtrasYen, rows: candidates.map(c => ({
    label: c.label, amount: c.syntheticYen, included: result.includedFixedIds.includes(c.id),
    rule: c.id === 'c' ? '別枠で併給' : 'A・Bの高い方を採用',
  })) };
}

// Precomputed, fictional allocations, not a new expense or allowance calculator.
export const expenseExample = {
  total: 700,
  lines: [{ label: '訪問間の移動', basis: '10 km × 20円/km', amount: 200 },
    { label: '駐車料', basis: '実費', amount: 500 }],
} as const;

export const revisions = {
  G0: { label: 'G0（初版）', workedSeconds: null, grossYen: 13540, id: '0001' },
  G1: { label: 'G1（1回目の訂正）', workedSeconds: 39600, grossYen: 19540, id: '0002' },
  G2: { label: 'G2（2回目の訂正）', workedSeconds: 36000, grossYen: 17540, id: '0003' },
} as const;
export type Revision = keyof typeof revisions;
const previous: Record<Revision, Revision | null> = { G0: null, G1: 'G0', G2: 'G1' };
export function readRevision(version: Revision) {
  const earlier = previous[version];
  const current = revisions[version];
  const before = earlier === null ? null : revisions[earlier];
  return { current, before, yenChange: before === null ? null : current.grossYen - before.grossYen,
    secondsChange: current.workedSeconds === null || before?.workedSeconds == null ? null : current.workedSeconds - before.workedSeconds };
}

export const formats = { seconds: '秒・ID先頭', hours: '時間（小数2桁）・金額先頭' } as const;
export type Format = keyof typeof formats;

// Demonstrate field order and precision only: never create bytes, files or actual payroll rows.
// Both presets refer to one closed fictional version and preserve the synthetic leading-zero ID.
export function previewRevisionFields(version: Revision, format: Format) {
  const row = revisions[version];
  if (row.workedSeconds === null) return { status: 'held', message: '実働時間が未確認のため、この版の行は表示できません。' } as const;
  const idColumn = { heading: '合成行ID', source: 'record_id' };
  const payColumn = { heading: '候補額（円）', source: 'gross_yen' };
  const columns = format === 'seconds'
    ? [idColumn, { heading: '実働（秒）', source: 'worked_time', unit: 'seconds', decimalPlaces: 0 }, payColumn]
    : [payColumn, idColumn, { heading: '実働（時間）', source: 'worked_time', unit: 'hours', decimalPlaces: 2 }];
  const projected = formatCanonicalPayrollCsvPreview({ schemaVersion: 1, format: 'csv', encoding: 'utf-8',
    revision: 'v1', templateId: `synthetic-${format}`, columns }, { id: row.id, workedSeconds: row.workedSeconds, grossYen: row.grossYen });
  if (projected.status !== 'preview_only') return { status: 'held', message: 'この書式では、元の精度を保った行を表示できません。' } as const;
  return { status: 'preview', version, fields: projected.headings.map((heading, index) => ({ heading, value: projected.cells[index] })) } as const;
}
