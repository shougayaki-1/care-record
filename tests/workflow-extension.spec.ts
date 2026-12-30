import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { generateUser, registerClient, setupNewOrg } from './helpers';
import { fixture, nativeVisit } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('記録作成を一度選ぶと審査に届き、承認後も提供原本は1時間のまま', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    const worker = generateUser(), reviewer = generateUser();
    await setupNewOrg(page, worker);
    await setupNewOrg(other, reviewer);
    const ids = fixture(worker.orgName, readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8')
      + nativeVisit(60) + readFileSync('scripts/testing/extension.psql', 'utf8'),
    ['-v', 'purpose=visit_comparison', '-v', 'reviewer_org=' + reviewer.orgName]);
    expect(ids).toMatch(/^[a-f0-9-]{36}\/[a-f0-9-]{36}$/);
    const [decision, ticket] = ids!.split('/');
    await page.goto('/app/attendance-v2/me/visit-extension/' + decision);
    await page.getByRole('button', { name: '記録作成', exact: true }).click();
    await expect(page.getByText('付随業務の候補')).toBeVisible();
    await other.goto('/app/attendance-v2');
    await other.locator('a[href="/app/attendance-v2/workflow/' + ticket + '"]').click();
    await other.getByRole('button', { name: '承認して反映' }).click();
    await expect(other.getByText('承認済み', { exact: true })).toBeVisible();
    await page.goto('/app/attendance-v2/me/visit-comparison/' + ticket);
    await expect(page.getByText('1時間15分0秒', { exact: true })).toBeVisible();
    await page.goto('/app/attendance-v2/me/visit-extension/' + decision);
    await expect(page.getByText('提供時間 1時間0分0秒')).toBeVisible();
  } finally { await other.close(); }
});

for (const [button, result, destination] of [
  ['サービス延長・記録の誤り', '提供記録の訂正案', 'correction'],
  ['理由を確認中', '確認待ち', 'clarification'],
] as const) {
  test('X02 ' + button + 'を再読しても原本を維持し付随時間を加算しない', async ({ page, browser }) => {
    test.slow();
    const other = await browser.newPage();
    try {
      const worker = generateUser(), reviewer = generateUser();
      await setupNewOrg(page, worker);
      const client = '確認中 合成利用者';
      await registerClient(page, client);
      await expect(page.locator('.MuiDrawer-modal')).toBeHidden();
      await setupNewOrg(other, reviewer);
      const ids = fixture(worker.orgName, readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8')
        + nativeVisit(60) + readFileSync('scripts/testing/extension.psql', 'utf8'),
      ['-v', 'purpose=visit_comparison', '-v', 'reviewer_org=' + reviewer.orgName]);
      expect(ids).toMatch(/^[a-f0-9-]{36}\/[a-f0-9-]{36}$/);
      const [decision, ticket] = ids!.split('/');
      await page.goto('/app/attendance-v2/me/visit-extension/' + decision);
      await page.getByRole('button', { name: button, exact: true }).click();
      await expect(page.getByText(result, { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByText(/勤怠の確定を保留/)).toBeVisible();
      await expect(page.getByText('提供時間 1時間0分0秒')).toBeVisible();
      await expect(page.getByText('延長時間 0時間15分0秒')).toBeVisible();
      await expect(page.getByRole('button', { name: '記録作成', exact: true })).toHaveCount(0);
      expect(fixture(worker.orgName, `select q.destination from private.attendance_v2_extension_review_queue q
        join private.attendance_v2_extension_links l using(decision_id)
        join private.attendance_v2_workflow_cases c using(ticket)
        where c.organization_id=:'office' and l.ticket=:'ticket' and l.decision_id=:'decision'
          and not exists(select from private.attendance_v2_workflow_applied where ticket=l.ticket);`,
      ['-v', 'ticket=' + ticket, '-v', 'decision=' + decision])).toBe(destination);
      await page.goto('/app/record');
      await page.getByText(client + ' 様', { exact: true }).click();
      await expect(page).toHaveURL(url => /\/app\/record\/[^/]+$/.test(url.pathname));
      const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      await page.getByLabel('開始日時', { exact: true }).fill(day + 'T09:00');
      await page.getByLabel('終了日時', { exact: true }).fill(day + 'T10:00');
      await page.getByLabel('サービス提供').fill('1');
      await page.getByLabel('移動', { exact: true }).fill('0.5');
      await page.getByLabel('精算額').fill('0');
      await page.getByRole('button', { name: '送信', exact: true }).click();
      await page.getByRole('button', { name: '送信する', exact: true }).click();
      await expect(page.getByText('記録を送信しました', { exact: true })).toBeVisible();
      await page.goto('/app/attendance-v2/me/visit-extension/' + decision);
      await expect(page.getByText(/勤怠の確定を保留/)).toBeVisible();
      await expect(page.getByText('提供時間 1時間0分0秒')).toBeVisible();
    } finally { await other.close(); }
  });
}
