import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { localAttendanceFixture } from './localAttendanceFixture';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');

test('委任と責任者交代の個別再認証・再送防止', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  await setupNewOrg(page, owner);
  // Use the same signed decisions as the transition tests. This browser
  // acts as the independently appointed holder. No other V1 role suffices.
  const source = readFileSync('supabase/tests/attendance_v2_privilege_lifecycle.test.sql', 'utf8');
  const helpers = source.slice(source.indexOf('create function pg_temp.vday'), source.indexOf('select is((select pg_catalog.count(*)'));
  const seed = source.slice(source.indexOf('insert into auth.users'), source.indexOf('-- The original lifecycle fixture'))
    .replace(/insert into public.organizations[^;]+;/, '')
    .replace('now(),now() from pg_catalog.generate_series(11,15) i;', 'now(),now() from pg_catalog.generate_series(11,15) i where i<>12;')
    .replace(/select lives_ok\(\$\$(select pg_temp.vchange[^$]+)\$\$[^;]+;/, '$1;')
    .replace(",'member' from generate_series(11,15) i;", ",'member' from generate_series(11,15) i where i<>12;");
  const load = (helpers + seed).replaceAll('fixture-510-', 'fixture-' + owner.orgName.slice(4) + '-');
  const result = localAttendanceFixture(owner.orgName, `
    create temp table test_keys as select i,gen_random_uuid() id from generate_series(1,1600) i;
    update test_keys set id=:'office' where i=1;
    update test_keys set id=:'operator' where i=12;
    create function pg_temp.vi(n integer) returns uuid language sql stable as
      $$select id from test_keys where i=n$$;
    ${load}
    select pg_temp.vchange(450,451,'delegate','envelope',12,13,true,'attendance-approve','other',pg_temp.vevent(141));
    select pg_temp.vchange(452,141,'replace','envelope',12,14,true,null,null,null,pg_temp.vevent(141),null,pg_temp.vevent(141));
    select count(*) from private.attendance_v2_authority_reviews join private.attendance_v2_privilege_decisions using(decision_id)
      where organization_id=:'office';`);
  expect(result).toBe('2');
  const home = '/app/attendance-v2';
  await page.goto(home);
  await page.getByRole('link', { name: '権限委任と責任者の管理' }).click();
  await expect(page.getByText('対象職員の合成氏名', { exact: false })).toBeVisible();
  await expect(page.getByText(/勤怠の承認（本人以外）/)).toBeVisible();
  for (const label of ['付与権限の委任', '責任者の交代']) {
    const form = page.getByRole('heading', { name: label, exact: true }).locator('..').locator('form');
    await form.getByLabel('現在のパスワード').fill(owner.password);
    await form.getByRole('button', { name: '本人確認してこの決裁を反映' }).click();
    await expect(page.getByText('決裁を反映しました。')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: label })).toHaveCount(0);
  }
  await expect(page.getByText('現在反映できる決裁はありません。')).toBeVisible();
  expect(localAttendanceFixture(owner.orgName, `select count(*) from private.attendance_v2_privilege_events e
    join private.attendance_v2_authority_reviews a using(decision_id) where e.organization_id=:'office'
    and e.kind in ('delegation','responsible');`)).toBe('2');
  expect(localAttendanceFixture(owner.orgName, `select count(*) from private.attendance_v2_privilege_events e
    where e.organization_id=:'office' and e.kind='grant';`)).toBe('0');
});
