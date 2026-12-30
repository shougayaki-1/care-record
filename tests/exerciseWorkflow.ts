import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';

export async function exerciseWorkflow(page: Page, other: Page, issue: number,
  purpose: string, label: string, submit: string, expected: string,
  scenario?: 'excess' | 'revoke' | 'source') {
  const owner = generateUser();
  const reviewer = generateUser();
  await setupNewOrg(page, owner);
  await setupNewOrg(other, reviewer);
  const customLeave = issue === 299 && scenario === 'source';
  const request = readFileSync('scripts/testing/request-' + issue + '.psql', 'utf8');
  const ticket = fixture(owner.orgName,
    readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8') +
    (customLeave ? request.replace("'statutory'", "'custom'") : request) + "\nselect :'ticket';",
    ['-v', 'extra_seconds=' + (scenario === 'excess' ? 60 : 0), '-v', 'purpose=' + purpose, '-v', 'reviewer_org=' + reviewer.orgName]);
  expect(ticket).toMatch(/^[a-f0-9-]{36}$/);
  const task = '/app/attendance-v2/workflow/' + ticket;
  const result = '/app/attendance-v2/me/' + purpose.replaceAll('_', '-') + '/' + ticket;
  const home = '/app/attendance-v2';
  await page.goto(home);
  await expect(page.locator('a[href="' + result + '"]')).toHaveCount(0);
  if (submit) {
    await page.locator('a[href="' + task + '"]').click();
    await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
    await page.getByRole('button', { name: submit }).click();
    await expect(page.getByText('審査待ち', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '承認して反映' })).toHaveCount(0);
  } else {
    await expect(page.locator('a[href="' + task + '"]')).toHaveCount(0);
  }
  await other.goto(home);
  await other.locator('a[href="' + task + '"]').click();
  if (customLeave) {
    await other.getByLabel('独自休暇の名称').fill('合成研修休暇');
    await other.getByRole('button', { name: '独自休暇を作成' }).click();
    await expect(other.getByRole('heading', { name: '合成研修休暇の適用条件' })).toBeVisible();
  }
  await other.getByRole('button', { name: '承認して反映' }).click();
  await expect(other.getByText('承認済み', { exact: true })).toBeVisible();
  await page.goto(home);
  await page.locator('a[href="' + result + '"]').click();
  await expect(page.getByText(expected, { exact: true })).toBeVisible();
  if (issue === 301) {
    await page.getByRole('link', { name: '締め版と算定対象を確認' }).click();
    await expect(page.getByText('締め第3版・単価第2版')).toBeVisible();
    await expect(page.getByText(/訪問\s+85\s+200円/)).toBeVisible();
    await expect(page.getByText(/夜勤\s+4\s+8000円/)).toBeVisible();
  }
  if (issue === 299) {
    await expect(page.getByText(/半日 要確認/)).toBeVisible();
    await expect(page.getByText(/現在の残数 4日/)).toBeVisible();
    if (!customLeave) await expect(page.getByText(/必要取得残数 2日/)).toBeVisible();
    await expect(page.getByText(/繰越 2日/)).toBeVisible();
    await expect(page.getByRole('heading', { name: customLeave ? '独自休暇の取得計画' : '年次有給休暇の取得計画' })).toBeVisible();
    await page.getByLabel('追加で取得したい日数（全日）').fill('2');
    await expect(page.getByText('取得後の見込み残数 2日')).toBeVisible();
    await page.reload();
    await expect(page.getByText('4日', { exact: true })).toBeVisible();
    await expect(page.getByText('取得後の見込み残数 2日')).toHaveCount(0);
  }
  if (issue === 300) {
    await expect(page.getByText(/単月\s+基準超過/)).toBeVisible();
    await expect(page.getByText(scenario === 'excess' ? /2か月平均\s+基準超過/ : /2か月平均\s+基準内/)).toBeVisible();
    if (scenario === 'excess') await expect(page.getByText('11時間0分0秒', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/3か月平均\s+期間不足/)).toBeVisible();
  }
  if (scenario === 'source') {
    expect(fixture(owner.orgName, readFileSync('scripts/testing/attendance-v2-workflow-change.psql', 'utf8'))).toBe('1');
    await other.reload();
    await expect(other.getByRole('button', { name: '承認を取り消す' })).toHaveCount(0);
  } else if (scenario === 'revoke') {
    fixture(owner.orgName, `insert into private.attendance_v2_workflow_revocations(ticket)
      select ticket from private.attendance_v2_workflow_cases where organization_id=:'office';`);
  } else {
    await other.getByRole('button', { name: '承認を取り消す' }).click();
    await expect(other.getByText('取消済み', { exact: true })).toBeVisible();
  }
  await page.reload();
  if (issue === 301) {
    await expect(page.getByText('締め第3版・単価第2版')).toHaveCount(0);
    await page.goto(result);
  }
  await expect(page.getByText(expected, { exact: true })).toHaveCount(0);
  expect(fixture(owner.orgName, `select count(*) from private.attendance_v2_workflow_cases c
    join private.attendance_v2_workflow_applied a using(ticket)
    join private.attendance_v2_workflow_events e on e.event_id=a.approval and e.actor_id=c.reviewer
    join private.attendance_v2_comparison_withdrawals w on w.decision_id=c.ticket
    where c.organization_id=:'office';`)).toBe('1');
  if (issue === 299) {
    await expect(page.getByText(/半日 要確認/)).toHaveCount(0);
    await expect(page.getByText(/現在の残数 4日/)).toHaveCount(0);
    if (!customLeave) await expect(page.getByText(/必要取得残数 2日/)).toHaveCount(0);
    expect(fixture(owner.orgName, `select count(*) from (select destination
      from private.attendance_v2_leave_postings p join private.attendance_v2_workflow_cases c using(source_version)
      where c.organization_id=:'office' group by destination having count(*)=2 and sum(delta)=0) s;`)).toBe('3');
  }
}
