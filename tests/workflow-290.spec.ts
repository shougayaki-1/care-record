import { test } from '@playwright/test';
import { exerciseWorkflow } from './exerciseWorkflow';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('訪問時間と請求の照合の独立決裁と本人公開・取消', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 290, 'visit_comparison', '訪問時間と請求の照合', '提供と付随業務を確認して提出', '1時間45分0秒');
  } finally { await other.close(); }
});
