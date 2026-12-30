import { readFileSync } from 'node:fs';
import { fixture } from './ownPublication';
import { generateUser, setupNewOrg } from './helpers';
import { expect, test } from '@playwright/test';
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

test('勤務上限の月不足・目標競合・健康管理の分離', async ({ page }) => {
  const owner = generateUser();
  await setupNewOrg(page, owner);
  const steps = ['attendance-v2-request', 'request-300', 'attendance-v2-approved-request', 'verify-300'];
  const sql = steps.map(name => readFileSync('scripts/testing/' + name + '.psql', 'utf8')).join('\n');
  const reply = fixture(owner.orgName, "savepoint checks;\n" + sql + "\nrollback to checks; select 'checked';",
    ['-v', 'purpose=work_limit']);
  expect(reply).toBe('checked');
});
