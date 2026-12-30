import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';

test.skip(process.env.E2E_PUNCH_JOURNAL !== 'true' || process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用DBで勤怠V2を有効にした場合だけ実行');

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

test('圏外の出勤を暗号化して再読し、オンラインで一度だけ同期する', async ({ page, context }) => {
  test.slow();
  const user = generateUser();
  await setupNewOrg(page, user);
  fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-punch.psql', 'utf8'));
  await page.goto('/app/attendance-v2/me/punch');
  const punch = page.getByRole('button', { name: '出勤', exact: true });
  await expect(punch).toBeEnabled();
  await context.setOffline(true);
  try {
    await page.getByRole('button', { name: '出勤', exact: true }).click();
    await expect(page.getByRole('button', { name: '未送信の打刻を再送' })).toBeEnabled();
  } finally { await context.setOffline(false); }
  await page.reload();
  await page.getByRole('button', { name: '未送信の打刻を再送' }).click();
  await expect(page.getByText(/出勤を受け付けました/)).toBeVisible();
  await page.reload();
  await expect(punch).toBeEnabled();
  expect(fixture(user.orgName, `select count(*) from private.attendance_v2_punch_receipts r
    join public.audit_events a on a.resource_id=r.receipt_id::text and a.organization_id=r.organization_id
    where r.organization_id=:'office' and r.actor_id=:'operator' and r.kind='clock_in'
      and a.action_type='attendance_v2.punch.accept';`)).toBe('1');
  await expect(page.getByText('退勤の打刻待ち')).toBeVisible();
  for (const label of ['休憩開始', '休憩終了', '退勤']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
  }
  await page.reload();
  await expect(page.getByText(/本日の打刻集計/)).toBeVisible();
  await expect(page.getByText('受付応答あり', { exact: true })).toHaveCount(4);
  fixture(user.orgName, "update private.attendance_v2_punch_permits set revoked_at=now() where organization_id=:'office';");
  await page.reload();
  await expect(punch).toHaveCount(0);
});
