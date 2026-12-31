// Isolated synthetic example from confirmedStatement.test.ts. No database access.
import { readOwnGrossComparison } from '../../src/features/attendance-v2/gross-pay/confirmedStatement';
import type { GrossPayComponentInput } from '../../src/features/attendance-v2/gross-pay/grossPayComponents';
const ref = (ref: string) => ({ ref, version: '1' });
const scope = { employer: 'E', worker: 'W', payrollContract: 'C', period: '2026-12', closeRevision: 'S' };
const base = (id: string) => ({ id, component: id, snapshotVersion: 'S', source: ref('source-' + id) });
function fixture() {
  const components: GrossPayComponentInput[] = [
    { ...base('基本給'), kind: 'supplied', amountYen: '220000' },
    { ...base('資格'), kind: 'supplied', amountYen: '10000' },
    { ...base('訪問'), kind: 'calculated', quantity: { unit: 'visit', value: 85 }, rate: { ...ref('v'), unit: 'visit', yen: '200' } },
    { ...base('時間外'), kind: 'calculated', quantity: { unit: 'second', value: 36000 }, rate: { ...ref('o'), unit: 'hour', yen: '1875' } },
    { ...base('夜勤'), kind: 'calculated', quantity: { unit: 'shift', value: 4 }, rate: { ...ref('n'), unit: 'shift', yen: '8000' } },
    { ...base('交通費'), kind: 'supplied', amountYen: '8400' },
  ];
  const lines = components.map((line,i) => ({ line, approval: ref('approval-' + i),
    units: Array.from({ length: i === 2 ? 85 : i === 4 ? 4 : 0 }, (_,j) => ref('unit-' + j)) }));
  const access = { scope, readOwn: true, publishPay: true, session: 'session', grant: 'grant', source: ref('internal'),
    required: structuredClone(lines) };
  const data = { scope, complete: true, sources: [access.source], lines };
  return { access, data, current: async () => access, load: async () => data };
}
async function publish() {
  const r = await readOwnGrossComparison(fixture());
  if (r.status !== 'comparison-only' || r.exactTotalYen.denominator !== '1') throw Error('held');
  const order = ['基本給', '資格', '訪問', '時間外', '夜勤', '交通費'];
  const values = order.flatMap(name => {
    const line = r.lines.find(row => row.component === name);
    if (!line) throw Error('missing');
    if (line.amount.denominator !== '1') throw Error('unrounded');
    return [...(line.quantity ? [line.quantity.value, Number(line.rateYen)] : []), Number(line.amount.numerator)];
  });
  console.log(JSON.stringify([...values, Number(r.exactTotalYen.numerator)]));
}
void publish();
