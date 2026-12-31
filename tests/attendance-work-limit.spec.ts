import { test } from '@playwright/test';
import { verifyPublication } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('勤務目標のお知らせの本人開示と取消', async ({ page }) => {
  test.slow();
  await verifyPublication(page, 300, 'work_limit', '勤務目標のお知らせ', '90%');
});
