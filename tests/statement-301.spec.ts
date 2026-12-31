import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';
import { payrollSettings } from './payrollPeriod';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_SETUP_ENABLED !== 'true', '専用の給与設定試験のみ');

test('給与契約の担当者が承認済み設定を選択し、初回給与期間を再読できる', async ({ page, browser }) => {
  test.slow();
  const operator = await browser.newPage();
  const worker = generateUser(), manager = generateUser();
  try {
    await setupNewOrg(page,worker);
    await setupNewOrg(operator,manager);
    const ready = fixture(worker.orgName,payrollSettings() + '\n'
      + readFileSync('scripts/testing/statement-policy-301.psql','utf8'),['-v','operator_org=' + manager.orgName]);
    expect(ready).toBe('true|false');
    await page.goto('/app/attendance-v2');
    await expect(page.getByRole('link',{name:'給与契約と初回期間を確認'})).toHaveCount(0);
    await operator.goto('/app/attendance-v2');
    await operator.getByRole('link',{name:'給与契約と初回期間を確認'}).click();
    await expect(operator.getByRole('heading',{name:'給与契約と初回期間'})).toBeVisible();
    await expect(operator.getByText(/初回は .* の前日まで/)).toBeVisible();
    await expect(operator.getByText(/確認 Synthetic payroll 16/)).toBeVisible();
    await operator.getByLabel('現在のパスワード').fill(manager.password);
    await operator.getByRole('button',{name:'この給与契約と初回期間を選択'}).click();
    await expect(operator.getByText('給与契約の設定を反映しました。',{exact:true})).toBeVisible();
    await operator.getByRole('button',{name:'設定を読み直す'}).click();
    await expect(operator.getByText('反映済み',{exact:true})).toBeVisible();
    await expect(operator.getByRole('button',{name:'この給与契約と初回期間を選択'})).toHaveCount(0);
    const counts = fixture(worker.orgName,`
      select (select count(*) from private.attendance_v2_statement_terms where organization_id=:'office'),
        (select count(*) from public.audit_events where organization_id=:'office' and action_type='attendance_v2.statement.policy'),
        (select count(*) from private.attendance_v2_statements where organization_id=:'office');`);
    expect(counts).toBe('1|1|0');
    await page.goto('/app/attendance-v2/admin/ordinary-payroll-candidate/settings');
    await expect(page.getByText(/Synthetic payroll 16/)).toHaveCount(0);
  } finally { await operator.close(); }
});
