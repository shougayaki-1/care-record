import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用DBで勤怠V2を有効にした場合だけ実行');

function fixture(org: string, sql: string, reviewer?: string) {
  if (reviewer !== undefined && !/^Org [a-f0-9]{8}$/.test(reviewer)) throw new Error('Synthetic reviewer only');
  const project = process.env.E2E_LOCAL_PROJECT ?? '';
  if (process.env.APP_ENV !== 'test' || process.env.E2E_TEST_ENV !== 'true'
    || !/^care-record-e2e-[0-9a-f]{10}$/.test(project) || !/^Org [a-f0-9]{8}$/.test(org)
    || new URL(process.env.E2E_SUPABASE_TARGET_URL!).hostname !== '127.0.0.1') throw new Error('Local fixture only');
  return execFileSync('docker', ['exec', '-i', 'supabase_db_' + project, 'psql', '-U', 'postgres',
    '-d', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'org=' + org, ...(reviewer ? ['-v', 'reviewer_org=' + reviewer, '-v', 'delegate_read=true'] : [])], {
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
    + readFileSync('scripts/testing/attendance-v2-employer-day.psql', 'utf8')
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

test('責任者が許可し、訂正時は再承認と再決裁まで非表示にする', async ({ page, browser }) => {
  test.slow();
  const user = generateUser();
  const reviewer = generateUser();
  const other = await browser.newPage();
  try {
    await setupNewOrg(page, user);
    await setupNewOrg(other, reviewer);
    const ticket = fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-multi-office.psql', 'utf8'), reviewer.orgName);
    expect(ticket).toMatch(/^[a-f0-9-]{36}$/);
    await page.goto('/app/attendance-v2/admin/closing/approved-month/' + ticket);
    const heading = page.getByRole('heading', { name: '複数事業所の通算実働（参考）' });
    await expect(heading).toHaveCount(0);
    await page.getByText('通算実働の閲覧を申請', { exact: true }).click();
    await page.getByRole('button', { name: 'この日の閲覧を申請' }).click();
    await expect(page.getByText(/申請を受け付けました/)).toBeVisible();
    await other.goto('/app/attendance-v2');
    const decision = other.getByRole('link', { name: /通算実働の閲覧決裁/ });
    await expect(decision).toHaveCount(1);
    await decision.click();
    const allow = other.getByRole('button', { name: 'この日の閲覧を許可' });
    const approved = other.getByText('閲覧を許可しました', { exact: true });
    await allow.click();
    await expect(approved).toBeVisible();
    await page.reload();
    await expect(page.getByText(/-01\s+9時間0分0秒/)).toBeVisible();
    fixture(user.orgName, `insert into private.attendance_v2_manual_revision_events(initial_revision,initial_review_version,organization_id,
 actor_id,request_id,action,reason,intervals,worked_seconds,mode_version,policy_version,actor_scope,recorded_at)
 select s.revision,r.version,s.organization_id,s.actor_id,gen_random_uuid(),'submit','Synthetic correction',
 jsonb_set(s.intervals,'{0,endSecond}',to_jsonb((s.intervals->0->>'endSecond')::bigint-3600)),
 s.provisional_worked_seconds-3600,s.mode_version,r.policy_version,'{}',clock_timestamp()
 from private.attendance_v2_manual_initial_submissions s join private.attendance_v2_manual_initial_reviews r on r.source_revision=s.revision
 join private.attendance_v2_month_close_cases c on c.organization_id=s.organization_id and c.period_start=s.work_date
 where c.organization_id=:'office';`);
    await page.reload();
    await expect(heading).toHaveCount(0);
    fixture(user.orgName, `insert into private.attendance_v2_manual_revision_events(initial_revision,initial_review_version,previous_version,organization_id,
 actor_id,request_id,action,mode_version,policy_version,actor_scope,recorded_at)
 select x.initial_revision,r.version,x.version,x.organization_id,r.actor_id,gen_random_uuid(),'approve',
 x.mode_version,x.policy_version,'{}',clock_timestamp()
 from private.attendance_v2_manual_revision_events x join private.attendance_v2_manual_initial_reviews r on r.version=x.initial_review_version
 where x.organization_id=:'office' and x.action='submit';`);
    expect(fixture(user.orgName, `select count(*) from private.attendance_v2_multi_office_days d
      join private.attendance_v2_multi_office_days old on old.version=d.previous_version
      where d.organization_id=:'office' and d.worked_seconds=28800 and old.worked_seconds=32400;`)).toBe('1');
    await other.reload();
    await expect(allow).toBeVisible();
    await page.reload();
    await expect(heading).toHaveCount(0);
    await allow.click();
    await expect(approved).toBeVisible();
    await page.reload();
    await expect(page.getByText(/-01\s+8時間0分0秒/)).toBeVisible();
    await other.getByRole('button', { name: '閲覧許可を取り消す' }).click();
    await expect(other.getByText('閲覧許可を取り消しました', { exact: true })).toBeVisible();
    await page.reload();
    await expect(heading).toHaveCount(0);
    expect(fixture(user.orgName, `select count(*) from private.attendance_v2_multi_office_days d
      join private.attendance_v2_multi_office_permits p on p.result_version=d.version
      join private.attendance_v2_multi_office_revocations r using(decision_id)
      where d.organization_id=:'office';`)).toBe('2');
  } finally { await other.close(); }
});
