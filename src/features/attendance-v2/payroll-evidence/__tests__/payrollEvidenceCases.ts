import assert from 'node:assert/strict';
import { displayYen, expenseExample, previewRevisionFields, readExtraExample, readRevision, readX10Example } from '../syntheticPayrollEvidence';

// The same assertions are registered by ordinary CI (Vitest) and the offline Node runner.
export function registerPayrollEvidenceChecks(check: (name: string, execute: () => void) => void) {
  check('X10 projects six original amounts and distinguishes supplied values from rates', () => {
    const result = readX10Example();
    assert.equal(result?.total, '306,150円');
    assert.deepEqual(result.lines.map(({ amount }) => amount), ['220,000円','10,000円','17,000円','18,750円','32,000円','8,400円']);
    assert.equal(result.lines[2].basis,'85件 × 200円（訪問単価 v7）');
    assert.equal(result.lines[2].evidence,'訪問件数（v1）');
    assert.equal(result.lines[2].origin,'単価から算定');
    assert.equal(result.lines[3].origin,'提供額');
  });
  check('X11 and the independent expense example are not summed', () => {
    const result = readExtraExample();
    assert.equal(result?.total,500);
    assert.deepEqual(result.rows.map(({ included }) => included),[false,true,true]);
    assert.equal(expenseExample.total,700);
    assert.deepEqual(expenseExample.lines.map(({ amount }) => amount),[200,500]);
  });
  check('only the immediate predecessor is compared; unknown and zero remain distinct', () => {
    assert.equal(readRevision('G0').before,null);
    assert.equal(readRevision('G0').yenChange,null);
    assert.equal(readRevision('G1').yenChange,6000);
    assert.equal(readRevision('G1').secondsChange,null);
    assert.equal(readRevision('G2').yenChange,-2000);
    assert.equal(readRevision('G2').secondsChange,-3600);
    assert.equal(displayYen(0),'0円');
    assert.equal(displayYen(null),'未確認');
  });
  for (const [version, format, expected] of [
    ['G1','seconds',['0002','39600','19540']], ['G1','hours',['19540','0002','11.00']],
    ['G2','seconds',['0003','36000','17540']], ['G2','hours',['17540','0003','10.00']],
  ] as const) check(`${version}, ${format}: field order, precision, leading-zero ID and amount`, () => {
    const output = previewRevisionFields(version,format);
    assert.equal(output.status,'preview');
    assert.equal(output.version,version);
    assert.deepEqual(output.fields.map(({ value }) => value),expected);
    assert.deepEqual(output.fields.map(({ heading }) => heading),format === 'hours'
      ? ['候補額（円）','合成行ID','実働（時間）'] : ['合成行ID','実働（秒）','候補額（円）']);
  });
  check('an incomplete version emits no partial row under either layout', () => {
    for (const format of ['seconds','hours'] as const) {
      const output = previewRevisionFields('G0',format);
      assert.equal(output.status,'held');
      assert.equal('fields' in output,false);
    }
  });
}
