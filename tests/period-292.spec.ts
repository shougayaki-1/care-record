import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';
import { payrollSettings } from './payrollPeriod';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の給与期間試験のみ');
for (const multirate of [false, true]) {
  test((multirate ? '跨月の単価変更と勤務手当' : '同一時給') + '｜16日始まりの給与を両月の締めから確定し本人が読み直せる', async ({ page }) => {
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
    let setup = [settings.slice(0, start), dates, settings.slice(end), policy, part('month')].join('\n')
      .replaceAll('pg_temp.today()-100', 'pg_temp.today()-145').replaceAll('pg_temp.today()-90', 'pg_temp.today()-138')
      .replaceAll('pg_temp.today()-80', 'pg_temp.today()-127').replaceAll('pg_temp.today()-89', 'pg_temp.today()-134')
      .replaceAll("interval '120 days'", "interval '172 days'").replaceAll("interval '100 days'", "interval '165 days'")
      .replaceAll("interval '99 days'", "interval '160 days'").replaceAll("interval '98 days'", "interval '159 days'");
    let value = part('value');
    if (multirate) {
      const master = setup.indexOf('insert into private.attendance_v2_payroll_item_master_offers');
      const items = setup.indexOf("jsonb_build_array(jsonb_build_object('itemId'", master);
      const after = setup.indexOf(",\n '{\"amountBasisId\"", items);
      const packet = value.indexOf('with packet as (');
      if (master < 0 || items < 0 || after < 0 || packet < 0) throw new Error('Missing multirate fixture');
      setup = setup.slice(0, items) + part('interval-items') + setup.slice(after);
      value = value.slice(0, packet) + part('interval');
    }
    const sql = [setup, String.raw`select :'end_day'::date as last_d, (:'start_day'::date+interval '1 month')::date as end_day \gset`,
      value, String.raw`select :'end_day' as start_day,:'last_d' as end_day \gset`, value,
      readFileSync('scripts/testing/interval-acceptance-292.psql', 'utf8')].join('\n');
    expect(fixture(worker.orgName, sql, [], 360_000)).toBe('checked');

    // The employee reads the published period before a new receipt invalidates it.
    const revise = () => expect(fixture(worker.orgName,
      readFileSync('scripts/testing/interval-receipt-292.psql', 'utf8'), [], 120_000)).toBe('checked');
    if (process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_CANDIDATE_ENABLED !== 'true'
      || process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_SOURCE_VERIFICATION_ENABLED !== 'true'
      || process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED !== 'true'
      || process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_VALUE_EVIDENCE_ENABLED !== 'true'
      || (multirate && process.env.CARE_RECORD_ATTENDANCE_V2_MULTIRATE_CANDIDATE_ENABLED !== 'true')) return revise();
    const wait = { timeout: 60_000 };
    await page.goto('/app/profile', wait);
    await page.getByRole('link', { name: '勤怠・給与', exact: true }).click(wait);
    await page.getByRole('link', { name: '自分の給与明細' }).click(wait);
    const picker = page.getByLabel('給与期間の開始月');
    await expect(picker).toHaveValue(/^\d{4}-\d{2}$/, wait);
    const month = await picker.inputValue();
    const [year, index] = month.split('-').map(Number);
    const days = new Date(Date.UTC(year, index, 0)).getUTCDate();
    const expected = multirate ? (days - 15) * 1600 + 15 * 1900 : days * 1500;
    const gross = page.getByRole('heading', { name: '控除前の総支給額 ' + expected.toLocaleString('ja-JP') + '円', exact: true });
    await expect(gross).toBeVisible(wait);
    await page.getByRole('button', { name: '明細を表示' }).click(wait);
    await expect(page).toHaveURL(new RegExp('statements\\?month=' + month + '$'), wait);
    await expect(page.getByText(month + '-16 から', { exact: false })).toBeVisible(wait);
    await expect(gross).toBeVisible(wait);
    revise();
    await page.goto('/app/attendance-v2', wait);
    await expect(page.getByRole('heading', { name: '自分の勤怠・申請', exact: true })).toBeVisible(wait);
    await expect(page.getByRole('link', { name: '自分の給与明細' })).toHaveCount(0);
  });
}
