import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';
import { payrollSettings } from './payrollPeriod';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の給与期間試験のみ');
test('隣接する二つの勤怠締めから16日開始の期間を確定し、本人が読み直せる', async ({ page }) => {
  test.setTimeout(420_000);
  const worker = generateUser();
  await setupNewOrg(page, worker);
  const part = (name: string) => readFileSync('scripts/testing/statement-' + name + '-301.psql', 'utf8');
  const settings = payrollSettings();
  const start = settings.indexOf("select (pg_temp.today()-interval '1 month')::date as start_day");
  const end = settings.indexOf('select private.record_attendance_v2_ordinary_payroll_setup', start);
  if (start < 0 || end < 0) throw new Error('Contract setup fixture changed');
  // Cover two complete monthly seals and the adjoining weeks. Set only
  // the payroll period to the 16th, leaving those seals untouched.
  const dates = String.raw`select (date_trunc('month',pg_temp.today()::timestamp-interval '6 days')-interval '2 months')::date as start_day,
    date_trunc('month',pg_temp.today()::timestamp-interval '6 days')::date as end_day \gset`;
  const policy = part('policy').replace(":'start_day'::date,:'end_day'::date",
    ":'start_day'::date+15,(:'start_day'::date+interval '1 month')::date+15");
  const setup = [settings.slice(0, start), dates, settings.slice(end), policy, part('month')].join('\n')
    .replaceAll('pg_temp.today()-100', 'pg_temp.today()-145').replaceAll('pg_temp.today()-90', 'pg_temp.today()-138')
    .replaceAll('pg_temp.today()-80', 'pg_temp.today()-127').replaceAll('pg_temp.today()-89', 'pg_temp.today()-134')
    .replaceAll("interval '120 days'", "interval '172 days'").replaceAll("interval '100 days'", "interval '165 days'")
    .replaceAll("interval '99 days'", "interval '160 days'").replaceAll("interval '98 days'", "interval '159 days'");
  const sql = [setup, String.raw`select :'end_day'::date as last_d, (:'start_day'::date+interval '1 month')::date as end_day \gset`,
    part('value'), String.raw`select :'end_day' as start_day,:'last_d' as end_day \gset`, part('value'),
    readFileSync('scripts/testing/interval-acceptance-292.psql', 'utf8')].join('\n');
  expect(fixture(worker.orgName, sql, [], 360_000)).toBe('checked');
});
