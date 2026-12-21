import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const formatterUrl = new URL('./formatDetailDateTime.ts', import.meta.url).href;
const child = `
  import { formatDetailDateTime } from ${JSON.stringify(formatterUrl)};
  const start = '2026-12-31T14:30:00Z';
  const end = '2026-12-31T16:30:00Z';
  console.log(JSON.stringify({
    hostOffset: new Date(start).getTimezoneOffset(),
    labels: [formatDetailDateTime(start), formatDetailDateTime(end), formatDetailDateTime('2027-01-01T01:30:00+09:00')],
  }));
`;

describe('statistics display calendar (#279)', () => {
  it.each([
    ['Asia/Tokyo', -540],
    ['UTC', 0],
    ['America/Los_Angeles', 480],
  ] as const)('shows the same JST detail labels across a month boundary in %s', (TZ, hostOffset) => {
    const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', child], {
      env: { NODE_ENV: 'test', TZ },
      encoding: 'utf8',
      timeout: 5_000,
    }));
    expect(result).toEqual({ hostOffset, labels: ['12/31 23:30', '1/1 01:30', '1/1 01:30'] });
  });
});
