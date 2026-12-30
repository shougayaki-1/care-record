import { test } from '@playwright/test';
import { exerciseWorkflow } from './exerciseWorkflow';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('勤務見込みの独立決裁と本人公開・取消', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 300, 'work_limit', '勤務見込み', '実績と予定を確認して提出', '90%');
  } finally { await other.close(); }
});

test('実績11時間を受け付け、2か月合計160時間1分の超過を確認', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 300, 'work_limit', '勤務見込み', '実績と予定を確認して提出', '90%', 'excess');
  } finally { await other.close(); }
});

test('訪問台帳の改版で再審査を一度だけ登録し、公開を停止する', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 300, 'work_limit', '勤務見込み', '実績と予定を確認して提出', '90%', 'source');
  } finally { await other.close(); }
});
