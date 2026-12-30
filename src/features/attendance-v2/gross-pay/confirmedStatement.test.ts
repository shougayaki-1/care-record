import { it, expect, vi } from 'vitest';
import { readOwnGrossComparison } from './confirmedStatement';
import type { GrossPayComponentInput } from './grossPayComponents';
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
  return { access, data, current: vi.fn(async () => access), load: vi.fn(async () => data) };
}
it('X10 verifies 85 visits, 4 shifts and exact time-based overtime without leaking private references', async () => {
  const f = fixture();
  const result = await readOwnGrossComparison(f);
  expect(result).toMatchObject({ status: 'comparison-only', exactTotalYen: { numerator: '306150', denominator: '1' } });
  expect(JSON.stringify(result)).not.toContain('source-');
  f.data.lines[2].units[84] = ref('unit-0');
  f.access.required = structuredClone(f.data.lines);
  expect(await readOwnGrossComparison(f)).toEqual({ status: 'unavailable' });
});
it('withholds pay when disabled, revoked, incomplete or multiple sources compete', async () => {
  const f = fixture();
  f.access.publishPay = false;
  expect(await readOwnGrossComparison(f)).toEqual({ status: 'unavailable' });
  expect(f.load).not.toHaveBeenCalled();
  f.access.publishPay = true;
  f.current.mockResolvedValueOnce(f.access).mockResolvedValueOnce({ ...f.access, grant: 'new' });
  expect(await readOwnGrossComparison(f)).toEqual({ status: 'unavailable' });
  f.data.sources.push(ref('external'));
  expect(await readOwnGrossComparison(f)).toEqual({ status: 'unavailable' });
  f.data.sources.pop();
  f.data.lines.pop();
  expect(await readOwnGrossComparison(f)).toEqual({ status: 'unavailable' });
});

it('rejects substitutions under unchanged line and approval identifiers', async () => {
  const f = fixture();
  f.data.lines[2].units[84].version = 'changed';
  expect(await readOwnGrossComparison(f)).toEqual({ status: 'unavailable' });
  const changed = fixture();
  const overtime = changed.data.lines[3].line;
  if (overtime.kind !== 'calculated' || !overtime.rate) throw Error();
  changed.data.lines[3].line = { ...overtime, rate: { ...overtime.rate, yen: '2000' } };
  expect(await readOwnGrossComparison(changed)).toEqual({ status: 'unavailable' });
});
