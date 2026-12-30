import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { fixture, nativeVisit } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('延長15分の理由を保存し、再読しても原本の提供時間を保つ', async ({ page }) => {
  test.slow();
  const user = generateUser();
  await setupNewOrg(page, user);
  const pair = fixture(user.orgName, readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8')
    + nativeVisit(60) + readFileSync('scripts/testing/extension.psql', 'utf8'), ['-v', 'purpose=visit_comparison']);
  expect(pair).toMatch(/^[a-f0-9-]{36}\/[a-f0-9-]{36}$/);
  const ticket = pair!.split('/')[0];
  await page.goto('/app/attendance-v2/me/visit-extension/' + ticket);
  await expect(page.getByText('延長時間 0時間15分0秒')).toBeVisible();
  await page.getByRole('button', { name: '記録作成', exact: true }).click();
  await expect(page.getByText('付随業務の候補')).toBeVisible();
  await page.reload();
  await expect(page.getByText('付随業務の候補')).toBeVisible();
  await expect(page.getByText('提供時間 1時間0分0秒')).toBeVisible();
  expect(fixture(user.orgName, `select count(*) from private.attendance_v2_extension_proposals p
    join private.attendance_v2_extension_review_queue q on q.decision_id=p.decision_id and q.destination='ancillary'
    join private.attendance_v2_published_comparisons c on c.decision_id=p.decision_id
    join public.audit_events a on a.resource_id=c.decision_id::text and a.organization_id=c.organization_id
    where c.organization_id=:'office' and p.reason='ancillary_work' and a.action_type='attendance_v2.extension.propose';`)).toBe('1');
});
