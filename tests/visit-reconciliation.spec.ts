import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { fixture, nativeVisit } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2環境のみ');

async function submit(page: Page) {
  await page.getByRole('checkbox', { name: 'この日の勤務・休憩の全区間を本人が確認しました' }).check();
  await page.getByRole('button', { name: '申告内容を確認', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: '表示内容を確認し、未確認の申告として提出します' }).check();
  await dialog.getByRole('button', { name: '未確認として提出する' }).click();
  await expect(page.getByText(/未確認の申告を記録しました/)).toBeVisible();
}

for (const correct of [false, true]) {
  test(correct ? '訪問延長を提供記録の訂正案に引き継ぎ、別担当の承認後に再照合' :
    '記録作成を申告に分け、承認済請求と確認済み事業所負担を実働から控除しない', async ({ page, browser }) => {
    test.slow();
    const admin = await browser.newPage();
    try {
      const owner = generateUser(), reviewer = generateUser();
      await setupNewOrg(page, owner);
      await setupNewOrg(admin, reviewer);
      // Reuse identities and #212 provision only. No attendance case, claim
      // quantity or duty submission exists before the following UI actions.
      const identities = readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8')
        .split('select gen_random_uuid() as source_id,')[0];
      const day = fixture(owner.orgName, identities + nativeVisit(correct ? 60 : 90)
        + readFileSync('scripts/testing/visit-duty-access.psql', 'utf8'), ['-v', 'reviewer_org=' + reviewer.orgName]);
      expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const ownPath = '/app/attendance-v2/me/visit-duty?date=' + day;
      const adminPath = '/app/attendance-v2/admin/visit-duty?date=' + day;
      await page.goto(ownPath);
      const start = page.getByLabel(/^区間 1 開始/);
      if (!await start.inputValue()) {
        await page.getByRole('combobox', { name: /^区間 1 の参考時刻を転記/ }).click();
        await page.getByRole('option', { name: /^参考 1：/ }).click();
      }
      await expect(start).toHaveValue('09:00:00');
      await page.getByLabel(/^区間 1 終了/).fill(correct ? '10:15:00' : '10:45:00');
      await page.getByRole('combobox', { name: '区間 1 の延長理由' }).click();
      await page.getByRole('option', { name: correct ? '提供時間の延長' : /記録作成などの付随業務/ }).click();
      if (!correct) {
        await expect(page.getByLabel(/^区間 2 開始/)).toHaveValue('10:30:00');
        await expect(page.getByRole('combobox', { name: '区間 2 の分類' })).toHaveText('内勤');
      }
      await submit(page);
      await admin.goto(adminPath);
      if (correct) {
        await admin.getByRole('button', { name: '訂正案を確認し提供記録を差し戻す' }).click();
        await expect(admin.getByText(/本人が勤務申告画面から訂正案を提出できます/)).toBeVisible();
        await page.reload();
        await page.getByRole('button', { name: '訂正案で提供記録を再提出' }).click();
        await expect(page.getByText(/提供記録を訂正して提出しました/)).toBeVisible();
        await admin.goto('/app/reports?recordStatus=pending&from=' + day + '&to=' + day);
        await admin.getByRole('checkbox', { name: /合成の訪問照合先の記録を選択/ }).check();
        await admin.getByRole('button', { name: '一括承認' }).click();
        await admin.getByRole('dialog').getByRole('button', { name: '承認する' }).click();
        await expect(admin.getByText('一括承認しました')).toBeVisible();
        await page.reload();
        await expect(page.getByLabel(/^区間 1 終了/)).toHaveValue('10:15:00');
        await expect(page.getByRole('combobox', { name: /延長理由/ })).toHaveCount(0);
        await submit(page);
        await admin.goto(adminPath);
      }
      await admin.getByRole('button', { name: 'この申告を独立確認' }).click();
      await admin.getByRole('dialog').getByRole('button', { name: '独立確認を記録' }).click();
      await expect(admin.getByText(/申告を独立確認しました/)).toBeVisible();
      await admin.reload();
      if (correct) {
        await expect(admin.getByText('当日の確認済み実働 75分')).toBeVisible();
        expect(fixture(owner.orgName, `select count(*) from public.report_corrections k join public.reports r on r.id=k.report_id
          join public.clients c on c.id=r.client_id join public.record_versions old on old.id=k.prior_revision_id
          where c.organization_id=:'office' and r.status='approved' and r.current_revision_id=k.corrected_revision_id
            and (old.snapshot->'report'->>'end_at')::timestamptz+interval '15 minutes'=r.end_at;`)).toBe('1');
      } else {
        await admin.getByText('承認済みの請求根拠を登録', { exact: true }).click();
        await admin.getByLabel(/^承認済み請求時間/).fill('60');
        await admin.getByRole('button', { name: '承認済みの根拠を保存' }).click();
        await expect(admin.getByText('請求根拠を保存しました。')).toBeVisible();
        await admin.reload();
        await expect(admin.getByText(/請求根拠不足.*正式確定を保留/)).toBeVisible();
        await expect(admin.getByText(/当日の確認済み実働 105分/)).toBeVisible();
        await admin.getByText('承認済みの請求根拠を訂正', { exact: true }).click();
        await expect(admin.getByLabel(/^承認済み請求時間/)).toHaveValue('60');
        await expect(admin.getByLabel(/^確認済み事業所負担/)).toHaveValue('');
        await admin.getByLabel(/^確認済み事業所負担/).fill('30');
        await admin.getByLabel(/^事業所負担の理由/).fill('合成の確認済み負担');
        await admin.getByRole('button', { name: '承認済みの根拠を保存' }).click();
        await expect(admin.getByText('請求根拠を保存しました。')).toBeVisible();
        await admin.reload();
        await expect(admin.getByText('確認済み請求対象外', { exact: true })).toBeVisible();
        await expect(admin.getByText(/当日の確認済み実働 105分（うち提供外の付随業務等 15分）/)).toBeVisible();
        await expect(admin.getByText(/提供 90分.*承認済み請求 60分.*確認済み事業所負担 30分/)).toBeVisible();
        await expect(admin.getByRole('button', { name: 'この申告を独立確認' })).toHaveCount(0);
      }
    } finally {
      await admin.close();
    }
  });
}
