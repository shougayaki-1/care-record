import { test } from '@playwright/test';
import { verifyPublication } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('自分の訪問時間の照合の本人開示と取消', async ({ page }) => {
  test.slow();
  await verifyPublication(page, 290, 'visit_comparison', '自分の訪問時間の照合', '1時間45分0秒');
});
