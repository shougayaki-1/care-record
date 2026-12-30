import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { fixture, nativeVisit } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');

for (const published of [true, false]) {
  test('提供原本の改版で' + (published ? '本人用の旧照合を停止' : '審査中の旧案を停止') + 'し、元の秒数に戻しても復帰しない', async ({ page, browser }) => {
    test.slow();
    const other = await browser.newPage();
    try {
      const worker = generateUser();
      const reviewer = generateUser();
      await setupNewOrg(page, worker);
      await setupNewOrg(other, reviewer);
      const ticket = fixture(worker.orgName,
        readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8') + nativeVisit(90)
        + readFileSync('scripts/testing/request-290.psql', 'utf8') + "\nselect :'ticket';",
      ['-v', 'purpose=visit_comparison', '-v', 'reviewer_org=' + reviewer.orgName]);
      expect(ticket).toMatch(/^[a-f0-9-]{36}$/);
      const task = '/app/attendance-v2/workflow/' + ticket;
      const result = '/app/attendance-v2/me/visit-comparison/' + ticket;
      await page.goto(task);
      await page.getByRole('button', { name: '提供と付随業務を確認して提出' }).click();
      await expect(page.getByText('審査待ち', { exact: true })).toBeVisible();
      await other.goto(task);
      const accept = other.getByRole('button', { name: '承認して反映' });
      await expect(accept).toBeVisible();
      const total = page.getByText('1時間45分0秒', { exact: true });
      if (published) {
        await accept.click();
        await expect(other.getByText('承認済み', { exact: true })).toBeVisible();
        await page.goto(result);
        await expect(total).toBeVisible();
      }
      const parameter = ['-v', 'ticket=' + ticket];
      const revise = (minutes: number) => expect(fixture(worker.orgName,
        readFileSync('scripts/testing/revise-290.psql', 'utf8'),
        [...parameter, '-v', 'revised_minutes=' + minutes])).toBe(String(minutes));

      revise(90); // 同時間帯で備考のみ変え、提供側の独立承認を取り直す。
      await page.reload();
      await other.reload();
      if (published) await expect(total).toBeVisible();
      else await expect(accept).toBeVisible();

      for (const minutes of [105, 90]) {
        revise(minutes);
        await other.reload();
        await expect(accept).toHaveCount(0);
        await expect(other.getByRole('button', { name: '承認を取り消す' })).toHaveCount(0);
        await page.goto(result);
        await expect(total).toHaveCount(0);
        await page.goto('/app/attendance-v2');
        await expect(page.locator('a[href="' + result + '"]')).toHaveCount(0);
      }

      // 通常の同期より前に旧版を止め、同期で一度だけ取り消す。
      const counts = () => fixture(worker.orgName, `
        select (select count(*) from private.attendance_v2_visit_comparison_retirements where source_version=c.source_version),
          (select count(*) from private.attendance_v2_workflow_revocations where ticket=c.ticket),
          (select count(*) from private.attendance_v2_workflow_applied where ticket=c.ticket),
          (select count(*) from private.attendance_v2_comparison_withdrawals where decision_id=c.ticket),
          (select count(*) from private.attendance_v2_visit_duty_declarations where organization_id=c.organization_id)
        from private.attendance_v2_workflow_cases c where c.ticket=:'ticket' and c.organization_id=:'office';`, parameter);
      expect(counts()).toBe(published ? '0|0|1|0|0' : '0|0|0|0|0');
      const sync = () => fixture(worker.orgName, "select private.attendance_v2_sync_report_changes(:'office',100);");
      expect(Number(sync())).toBeGreaterThan(0);
      expect(sync()).toBe('0');
      expect(counts()).toBe(published ? '1|1|1|1|0' : '1|1|0|0|0');
      await page.goto(result);
      await expect(total).toHaveCount(0);
    } finally {
      await other.close();
    }
  });
}
