import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { localAttendanceFixture } from './localAttendanceFixture';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');

async function selectRate(page: Page, yen: '1,250' | '1,300') {
  const proposal = page.getByText(new RegExp('提案.*' + yen)).locator('..');
  await proposal.getByText('この事業所の改定案を反映対象にする').click();
}

test('X04 単価案の確認中に別担当者が先に反映したら最新の差分を表示', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    const a = generateUser(), b = generateUser();
    await setupNewOrg(page, a);
    await setupNewOrg(other, b);
    // Reuse the actual issue, independent review and apply sequence from
    // the office grant test with fresh accounts and object keys in this run.
    const file = readFileSync('supabase/tests/attendance_v2_office_settings_authority.test.sql', 'utf8');
    const seed = file.slice(file.indexOf('create extension'), file.indexOf('create function pg_temp.rate_preview'))
      .replace('select plan(58);', 'select no_plan();')
      .replace(/create function pg_temp.ov\(i integer\)[\s\S]*?\$\$;/, `
        create temp table rate_keys as select i,gen_random_uuid() id from generate_series(1,5100) i;
        update rate_keys set id=:'office' where i=1;
        update rate_keys set id=:'operator' where i=15;
        update rate_keys set id=(select m.user_id from public.organization_members m join public.organizations o
          on m.organization_id=o.id and m.role='owner' where o.name=:'other_org') where i=18;
        create function pg_temp.ov(n int) returns uuid language sql stable security definer set search_path=pg_temp as
        $function$select id from rate_keys where i=n$function$;`)
      .replace('from pg_catalog.generate_series(11,18) i;', 'from pg_catalog.generate_series(11,18) i where i not in (15,18);')
      .replace("(pg_temp.ov(1),'Synthetic 206 workspace'),", '')
      .replace('from (values(11),(12),(13),(14),(15),(18)) z(i);', 'from (values(11),(12),(13),(14),(18)) z(i);')
      .replace('pg_temp.ov(118),10001,', "pg_temp.ov(118),nextval('private.attendance_v2_gate_version'),")
      .replace("repeat('a',64)", "encode(extensions.digest(pg_temp.ov(119)::text,'sha256'),'hex')")
      .replace("lpad(i::text,64,'0')", "encode(extensions.digest(pg_temp.ov(i)::text,'sha256'),'hex')")
      .replace('FIXTURE-208', 'FIXTURE-' + a.orgName.slice(4).toUpperCase())
      .replaceAll('fixture-208-', 'fixture-' + a.orgName.slice(4) + '-')
      .replace("lpad(i::text,43,'w')", "lpad(pg_temp.ov(4000+i)::text,43,'w')");
    localAttendanceFixture(a.orgName, seed, ['-v', 'other_org=' + b.orgName]);
    const path = '/app/attendance-v2/settings/rates';
    await page.goto(path);
    await other.goto(path);
    await expect(page.getByText(/試算.*10,400/)).toBeVisible();
    await expect(page.getByText(/基本時給は何円ですか/)).toHaveCount(3);
    await selectRate(page, '1,300');
    await selectRate(other, '1,250');
    const confirm = '選択した基本時給を承認して反映';
    await other.getByRole('button', { name: confirm }).click();
    await expect(other.getByText(/設定が変更されました/)).toBeVisible();
    await page.getByRole('button', { name: confirm }).click();
    await expect(page.getByText(/反映結果を確認できません/)).toBeVisible();
    await expect(page.getByText(/現行.*1,250/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: confirm })).toHaveCount(0);
    expect(localAttendanceFixture(a.orgName, `select count(*) from private.attendance_v2_rate_applications a
     join private.attendance_v2_rate_documents d using(resource_id) where d.organization_id=:'office';`)).toBe('1');
  } finally { await other.close(); }
});
