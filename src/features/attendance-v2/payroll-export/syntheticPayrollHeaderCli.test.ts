import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const order = 'record_id,worked_time,gross_yen';
const defaults = ['utf-8', order, 'seconds', '0'];
function check(input: string | Buffer, code: number, args = defaults) {
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/testing/check-synthetic-payroll-header.ts', ...args],
    { input, encoding: 'utf8', timeout: 10000 });
  expect(child.status).toBe(code);
  expect(child.stderr).toBe('');
  expect(child.stdout).not.toContain('private-example');
  return JSON.parse(child.stdout);
}

describe('#305 offline template comparison', () => {
  it('accepts matching source order, quoted aliases and the requested BOM', () => {
    const result = check('\uFEFF"確定実働",総支給額（円）,識別子\r\n', 0,
      ['utf-8-bom', 'worked_time,gross_yen,record_id', 'seconds', '0']);
    expect(result.status).toBe('synthetic_match');
    expect(result.precisionChecks).toEqual([1, 30, 60, 7200, 28830].map(seconds => ({ seconds, exact: true })));
  });

  it('reports misplaced, missing and unknown fields without reflecting unknown headings', () => {
    const result = check('\uFEFFworked_time,record_id,private-example', 1);
    expect(result).toMatchObject({
      status: 'needs_review', reason: 'unmapped_column', encodingMatches: false, missing: ['gross_yen'],
      columns: [
        { index: 0, expected: 'record_id', candidate: 'worked_time', matches: false },
        { index: 1, expected: 'worked_time', candidate: 'record_id', matches: false },
        { index: 2, expected: 'gross_yen', candidate: null, matches: false },
      ],
    });
    expect(result).not.toHaveProperty('precisionChecks');
  });

  it('reports both adjacent gaps without deciding how to round the 30-second remainder', () => {
    const result = check(order, 1, ['utf-8', order, 'hours', '2']);
    expect(result.precisionChecks).toEqual([
      { seconds: 1, exact: false, lowerBySeconds: '1.00', higherBySeconds: '35.00' },
      { seconds: 30, exact: false, lowerBySeconds: '30.00', higherBySeconds: '6.00' },
      { seconds: 60, exact: false, lowerBySeconds: '24.00', higherBySeconds: '12.00' },
      { seconds: 7200, exact: true },
      { seconds: 28830, exact: false, lowerBySeconds: '30.00', higherBySeconds: '6.00' },
    ]);
    const precise = check(order, 1, ['utf-8', order, 'minutes', '9']);
    expect(precise.precisionChecks[0]).toEqual({ seconds: 1, exact: false,
      lowerBySeconds: '0.000000040', higherBySeconds: '0.000000020' });
  });

  it.each([
    [order + '\nprivate-example', 'multiple_lines'], ['a'.repeat(4097), 'too_large'],
    [Buffer.from([0xff]), 'invalid_encoding'], ['=private-example', 'unsafe_heading'],
  ] as const)('rejects malformed input %#', (input, reason) => {
    expect(check(input, 2)).toMatchObject({ status: 'held', reason });
  });
  it('rejects duplicate expected sources before inspecting stdin', () => {
    expect(check('private-example', 2, ['utf-8', 'record_id,record_id,gross_yen', 'seconds', '0']))
      .toEqual({ status: 'held', reason: 'invalid_arguments_or_missing_pipe' });
  });
});
