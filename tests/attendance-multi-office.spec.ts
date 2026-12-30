import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用DBで勤怠V2を有効にした場合だけ実行');

function fixture(org: string, sql: string) {
  const project = process.env.E2E_LOCAL_PROJECT ?? '';
  if (process.env.APP_ENV !== 'test' || process.env.E2E_TEST_ENV !== 'true'
    || !/^care-record-e2e-[0-9a-f]{10}$/.test(project) || !/^Org [a-f0-9]{8}$/.test(org)
    || new URL(process.env.E2E_SUPABASE_TARGET_URL!).hostname !== '127.0.0.1') throw new Error('Local fixture only');
  return execFileSync('docker', ['exec', '-i', 'supabase_db_' + project, 'psql', '-U', 'postgres',
    '-d', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'org=' + org], {
    input: `begin;
      select o.id as office,m.user_id as operator from public.organizations o
      join public.organization_members m on m.organization_id=o.id and m.role='owner'
      join public.profiles p on p.id=m.user_id and p.last_organization_id=o.id
      where o.name=:'org' \\gset
      ${sql}
      commit;`,
    encoding: 'utf8', timeout: 20000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim().split('\n').at(-1);
}

test('月締めの専用許可がある日だけ通算し、失効後は表示しない', async ({ page }) => {
  test.slow();
  const user = generateUser();
  await setupNewOrg(page, user);
  const ticket = fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-multi-office.psql', 'utf8')
    + "\nselect :'ticket';");
  expect(ticket).toMatch(/^[a-f0-9-]{36}$/);
  await page.goto('/app/attendance-v2/admin/closing/approved-month/' + ticket);
  const heading = page.getByRole('heading', { name: '複数事業所の通算実働（参考）' });
  await expect(page.getByText('Synthetic original', { exact: true })).toBeVisible();
  await expect(heading).toHaveCount(0);
  fixture(user.orgName, `insert into private.attendance_v2_multi_office_permits
    select gen_random_uuid(),c.case_id,d.version,now()+interval '5 minutes'
    from private.attendance_v2_month_close_cases c join private.attendance_v2_multi_office_days d using(organization_id,worker_id,employer_id)
    where c.organization_id=:'office' and c.operator_id=:'operator';`);
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(page.getByText(/-01\s+9時間0分0秒/)).toBeVisible();
  await expect(page.getByText(/-02\s+8時間0分0秒/)).toBeVisible();
  await expect(page.getByText('Synthetic second workplace')).toHaveCount(0);
  const reads = fixture(user.orgName, `insert into private.attendance_v2_multi_office_revocations(decision_id)
    select decision_id from private.attendance_v2_multi_office_permits join private.attendance_v2_month_close_cases using(case_id)
    where organization_id=:'office';
    select count(*) from public.audit_events where organization_id=:'office' and actor_id=:'operator'
      and action_type='attendance_v2.multi_office.read';`);
  expect(Number(reads)).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByText('Synthetic original', { exact: true })).toBeVisible();
  await expect(heading).toHaveCount(0);
});
