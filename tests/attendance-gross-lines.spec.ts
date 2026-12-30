import { test } from '@playwright/test';
import { verifyPublication } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('自分の支給明細（比較用）の本人開示と取消', async ({ page }) => {
  test.slow();
  await verifyPublication(page, 301, 'gross_lines', '自分の支給明細（比較用）', '306,150円');
});
