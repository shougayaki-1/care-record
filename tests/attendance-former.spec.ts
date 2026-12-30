import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { localAttendanceFixture } from './localAttendanceFixture';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');

test('期限後の開示・訂正依頼、個別延長後の受取、再遮断', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  await setupNewOrg(page, owner);
  const src = readFileSync('supabase/tests/attendance_v2_former_desk.test.sql', 'utf8');
  const block = (from: string, to: string) => {
    const start = src.indexOf(from);
    const end = src.indexOf(to, start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    return src.slice(start, end);
  };
  const keys = `
    create temp table test_keys as select i,gen_random_uuid() id from generate_series(1,400) i;
    update test_keys set id=:'operator' where i=22;
    create function pg_temp.i509(n integer) returns uuid language sql stable as
      $$select id from test_keys where i=n$$;
    ${block('create function pg_temp.today509', 'create function pg_temp.until306')}`;
  // The signed-in user's current workspace is deliberately unrelated to the former employer.
  const seed = block('create function pg_temp.until306', '-- End of #306 ledger seed.')
    .replace('from (values (21),(22),(23))', 'from (values (21),(23))')
    .replaceAll("'fixture-office-", "'former-" + owner.orgName.slice(4) + "-");
  expect(localAttendanceFixture(owner.orgName, keys + seed + `
    select count(*) from private.attendance_v2_identity_former_grants where actor_id=:'operator';`)).toBe('2');
  await page.goto('/attendance-v2/former');
  await expect(page.getByRole('heading', { name: '退職後の本人窓口' })).toBeVisible();
  await expect(page.getByText(/12,800円|公開済み給与明細/)).toHaveCount(0);
  await page.getByRole('button', { name: '本人情報の開示を依頼' }).click();
  await expect(page.getByText(/受付番号　/)).toHaveCount(1);
  await page.getByLabel('訂正対象日').fill(new Date(Date.now() - 11 * 86400000).toISOString().slice(0, 10));
  await page.getByRole('button', { name: 'この日の訂正を申請' }).click();
  await expect(page.getByText(/訂正申請を受け付けました/)).toBeVisible();
  const extend = block('-- Extension appointment', '-- Verify receipt');
  expect(localAttendanceFixture(owner.orgName, keys + `
    update test_keys set id=(select distinct grant_id from private.attendance_v2_identity_former_grants
      where actor_id=:'operator') where i=130;
    ${extend}
    select count(*) from private.attendance_v2_former_contacts c
      join private.attendance_v2_former_desks d using(desk_id)
      join private.attendance_v2_identity_former_grants g on g.version=d.grant_version where g.actor_id=:'operator';`)).toBe('2');
  await page.reload();
  await expect(page.getByText(/控除前の確定額　12,800円/)).toBeVisible();
  await expect(page.getByText(/時給　1,600円/)).toBeVisible();
  expect(localAttendanceFixture(owner.orgName, `
    update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=(
      select distinct organization_id from private.attendance_v2_identity_former_grants where actor_id=:'operator');
    select 'stopped';`)).toBe('stopped');
  await page.reload();
  await expect(page.getByText(/本人窓口|12,800円|受付番号　/)).toHaveCount(0);
});
