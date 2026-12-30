import { expect, test } from '@playwright/test';
import { verifyPublication } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('自分の支給明細（比較用）の本人開示と取消', async ({ page }) => {
  test.slow();
  await verifyPublication(page, 301, 'gross_lines', '自分の支給明細（比較用）', '306,150円', async () => {
    for (const [label, rule] of [['訪問手当', '85件 × 200円'], ['夜勤手当', '4回 × 8,000円'], ['時間外手当', '36000秒 ÷ 3,600 × 1,875円']]) {
      await page.getByText(label + 'の根拠', { exact: true }).click();
      await expect(page.getByText(rule, { exact: true })).toBeVisible();
    }
  });
});
