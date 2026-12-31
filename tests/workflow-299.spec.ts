import { readFileSync } from 'node:fs';
import { fixture } from './ownPublication';
import { generateUser, setupNewOrg } from './helpers';
import { expect, test } from '@playwright/test';
import { exerciseWorkflow } from './exerciseWorkflow';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('全日休暇の独立決裁と本人公開・取消', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 299, 'leave_effect', '全日休暇', 'この日の全日休暇を申請', '4日');
  } finally { await other.close(); }
});

test('訪問台帳の改版で再審査を一度だけ登録し、公開を停止する', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 299, 'leave_effect', '全日休暇', 'この日の全日休暇を申請', '4日', 'source');
  } finally { await other.close(); }
});

test('失効・取得期限と再取込・逆仕訳', async ({ page }) => {
  const owner = generateUser();
  await setupNewOrg(page, owner);
  const steps = ['attendance-v2-request', 'request-299', 'attendance-v2-approved-request', 'verify-299'];
  const sql = steps.map(name => readFileSync('scripts/testing/' + name + '.psql', 'utf8')).join('\n');
  const reply = fixture(owner.orgName, "savepoint checks;\n" + sql + "\nrollback to checks; select 'checked';",
    ['-v', 'purpose=leave_effect']);
  expect(reply).toBe('checked');
});

test('全日ルールがない申請は通常決裁できず残数・予定・給与候補を変えない', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 299, 'leave_effect', '全日休暇', 'この日の全日休暇を申請', '4日', 'leave-rules-missing');
  } finally { await other.close(); }
});

test('条件欠損時の通常の承認RPCは決裁・転記・公開を一切確定しない', async ({ page }) => {
  const worker = generateUser();
  await setupNewOrg(page, worker);
  const request = readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8')
    + '\n' + readFileSync('scripts/testing/request-299.psql', 'utf8');
  const sql = readFileSync('scripts/testing/verify-299-missing-rule.psql', 'utf8');
  expect(fixture(worker.orgName, 'savepoint missing;\n' + request + '\n' + sql
    + "\nrollback to missing; select 'checked';", ['-v', 'purpose=leave_effect', '-v', 'omit_leave_rules=true'])).toBe('checked');
});
