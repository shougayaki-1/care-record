import { readFileSync } from 'node:fs';
import { fixture } from './ownPublication';
import { generateUser, setupNewOrg } from './helpers';
import { expect, test } from '@playwright/test';
import { exerciseWorkflow } from './exerciseWorkflow';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');
test('給与明細の本人公開の独立決裁と本人公開・取消', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 301, 'gross_lines', '給与明細の本人公開', '', '306,150円');
  } finally { await other.close(); }
});

test('公開権限の失効で本人明細と根拠を同時に非表示', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 301, 'gross_lines', '給与明細の本人公開', '', '306,150円', 'revoke');
  } finally { await other.close(); }
});

test('訪問台帳の改版で再審査を一度だけ登録し、公開を停止する', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 301, 'gross_lines', '給与明細の本人公開', '', '306,150円', 'source');
  } finally { await other.close(); }
});

test('X10 本人給与を停止すると比較額・根拠・一覧を非表示、再開でも旧版は復活しない', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    await exerciseWorkflow(page, other, 301, 'gross_lines', '給与明細の本人公開', '', '306,150円', 'payroll-off');
  } finally { await other.close(); }
});

test('複数単価の条件不足、同順位の競合、原精度の維持', async ({ page }) => {
  const owner = generateUser();
  await setupNewOrg(page, owner);
  const steps = ['attendance-v2-request', 'request-301', 'attendance-v2-approved-request', 'verify-301'];
  const sql = steps.map(name => readFileSync('scripts/testing/' + name + '.psql', 'utf8')).join('\n');
  const reply = fixture(owner.orgName, "savepoint checks;\n" + sql + "\nrollback to checks; select 'checked';",
    ['-v', 'purpose=gross_lines']);
  expect(reply).toBe('checked');
});
