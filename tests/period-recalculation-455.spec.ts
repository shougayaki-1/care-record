import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';
import { acceptedTerms, payrollSettings } from './payrollPeriod';

test.use({ timezoneId: 'Asia/Tokyo' });
test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠試験のみ');
test('給与期の初回生成、失敗回復、通常の内勤保存から日次照合で差分だけを再計算', async ({ page }) => {
  test.slow();
  const actor = generateUser();
  await setupNewOrg(page, actor);
  const day = fixture(actor.orgName, [payrollSettings(), acceptedTerms(),
    readFileSync('scripts/testing/period-recovery-455.psql', 'utf8')].join('\n'));
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  await page.goto('/app/internal-work');
  await page.getByRole('button', { name: '内勤を記録', exact: true }).click();
  const entry = page.getByRole('dialog', { name: '内勤を記録', exact: true });
  await entry.getByRole('combobox', { name: /担当スタッフ/ }).click();
  await page.getByRole('option', { name: 'Synthetic original', exact: true }).click();
  await entry.getByLabel('件名').fill('給与期間の社内研修');
  await entry.getByLabel('開始日時').fill(day + 'T10:00');
  await entry.getByLabel('終了日時').fill(day + 'T11:00');
  await entry.getByRole('button', { name: '保存', exact: true }).click();
  await expect(entry).toBeHidden();

  const count = `select count(*),count(distinct v.input_pin),bool_and(v.worked_seconds is null)
    from private.attendance_v2_period_observations v join private.attendance_v2_contract_periods p using(period_id)
    where p.organization_id=:'office';`;
  expect(fixture(actor.orgName, count)).toBe('1|1|t');
  const reconcile = `update private.attendance_v2_period_scans s set next_at=clock_timestamp(),checked_cycle=current_date-2
    from private.attendance_v2_statement_terms t where t.mandate_id=s.mandate_id and t.organization_id=:'office';
    select private.attendance_v2_period_tick(20);`;
  expect(fixture(actor.orgName, reconcile + count)).toBe('2|2|t');
  expect(fixture(actor.orgName, reconcile + count)).toBe('2|2|t');
  // Stop after the save. Old jobs cannot acquire approval or update a version.
  expect(fixture(actor.orgName, `update private.attendance_v2_office_controls set mode='normal-stop'
    where organization_id=:'office';` + reconcile + `select private.attendance_v2_run_period(period_id)
    from private.attendance_v2_contract_periods where organization_id=:'office';`)).toBe('held');
  expect(fixture(actor.orgName, count)).toBe('2|2|t');
});
