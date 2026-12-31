import { test } from '@playwright/test';
import { verifyPublication } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('全日休暇の反映候補の本人開示と取消', async ({ page }) => {
  test.slow();
  await verifyPublication(page, 299, 'leave_effect', '全日休暇の反映候補', '4日');
});
