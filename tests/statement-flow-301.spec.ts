import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';
import { payrollSettings } from './payrollPeriod';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_SETUP_ENABLED !== 'true'
  || process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED !== 'true'
  || process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_CANDIDATE_ENABLED !== 'true'
  || process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_SOURCE_VERIFICATION_ENABLED !== 'true'
  || process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_VALUE_EVIDENCE_ENABLED !== 'true', '給与明細の専用試験のみ');

const roles = ['reviewer', 'finalizer', 'publisher', 'issuer', 'reader'];
const wait = { timeout: 60_000 };
const x10 = process.env.CARE_RECORD_ATTENDANCE_V2_MULTIRATE_CANDIDATE_ENABLED === 'true';
const statementSql = (part: string) => readFileSync('scripts/testing/statement-' + part + '-301.psql','utf8');

function statementMonthSql() {
  // Pick the latest month with at least six subsequent days for the
  // adjoining week. Use the exact registered rate source for this contract.
  let source = payrollSettings()
    .replaceAll("(pg_temp.today()-interval '1 month')", "(date_trunc('month',(pg_temp.today()-6)::timestamp)-interval '1 month')");
  let material = statementSql('value');
  if (x10) {
    const master = source.indexOf('insert into private.attendance_v2_payroll_item_master_offers');
    const start = source.indexOf("jsonb_build_array(jsonb_build_object('itemId'", master);
    const end = source.indexOf(",\n '{\"amountBasisId\"", start);
    const packet = material.indexOf('with packet as (');
    if (master < 0 || start < 0 || end < 0 || packet < 0) throw new Error('Payroll source fixture changed');
    source = source.slice(0, start) + statementSql('items') + source.slice(end);
    material = material.slice(0, packet) + statementSql('multirate');
  }
  return [source, statementSql('policy'), statementSql('month'), material].join('\n');
}

function closeMonth(org: string, actors: ReturnType<typeof generateUser>[]) {
  const input = statementMonthSql();
  const value = fixture(org, input, roles.flatMap((role, i) => ['-v','statement_' + role + '=' + actors[i].orgName]), 120_000);
  expect(value).toMatch(/^[a-f0-9-]{36}\|(28|29|30|31)$/);
  const [id, days] = value!.split('|');
  return x10 ? { id, seconds: (Number(days) + 5 * 9) * 3600, overtime: 36000, gross: 306150 }
    : { id, seconds: Number(days) * 3600, overtime: 0, gross: Number(days) * 1500 };
}

test((x10 ? 'X10 複合単価' : '単一時給') + 'で給与明細を作成して本人公開し、確定CSVと突合する', async ({ page, browser }) => {
  test.setTimeout(600_000);
  const worker = generateUser();
  const actors = roles.map(() => generateUser());
  const pages: Page[] = [];
  try {
    await setupNewOrg(page, worker);
    for (const user of actors) {
      const actor = await browser.newPage();
      pages.push(actor);
      await setupNewOrg(actor, user);
    }
    const { id, seconds, gross, overtime } = closeMonth(worker.orgName, actors);
    const expected = '控除前の総支給額 ' + gross.toLocaleString('ja-JP') + '円';
    const amount = (owner: Page) => owner.getByRole('heading', { name: expected, exact: true });
    const [review, finalize, publish, issue, retrieve] = pages;
    const launch = '/app/attendance-v2';
    await review.goto('/app/profile', wait);
    await review.getByRole('link', { name: '勤怠・給与', exact: true }).click(wait);
    await review.getByRole('link', { name: '支給額候補を開く' }).click(wait);
    await review.getByRole('link', { name: /候補と根拠を確認/ }).click(wait);
    await review.getByRole('link', { name: '給与明細の作成・確認と公開' }).click(wait);
    await expect(amount(review)).toBeVisible(wait);
    if (x10) {
      await expect(review.locator('summary').filter({hasText:/円$/})).toHaveCount(6);
      for (const item of ['基本給 220,000円', '資格手当 10,000円', '訪問手当 17,000円', '夜勤手当 32,000円', '時間外 18,750円', '通勤手当 8,400円']) {
        await expect(review.getByText(item, { exact: true })).toBeVisible();
      }
      await review.getByText('訪問手当 17,000円', { exact: true }).click();
      await expect(review.getByText(/^\d{4}-\d{2}-\d{2}\s+85件 × 200円$/u)).toBeVisible();
    }
    const path = new URL(review.url()).pathname;
    expect(path).toBe(launch + '/admin/ordinary-payroll-candidate/' + id + '/statement');
    await review.getByRole('button', { name: '明細を作成' }).click();
    await expect(review.getByText(/明細を作成しました。/)).toBeVisible(wait);
    await review.getByRole('button', { name: '状況を読み直す' }).click(wait);
    for (const [i, button, done] of [
      [0, '算定根拠を確認', /算定根拠を確認しました。/],
      [1, '総支給額を確定', /総支給額を確定しました。/],
      [2, 'CSV発行を承認して本人に公開', /本人にこの明細を公開しました。/],
    ] as const) {
      if (i === 2) {
        await page.goto(launch, wait);
        await expect(page.getByRole('link', { name: '自分の給与明細' })).toHaveCount(0);
      }
      const actor = [review, finalize, publish][i];
      if (i !== 0) await actor.goto(path, wait);
      await expect(amount(actor)).toBeVisible(wait);
      await actor.getByLabel('現在のパスワード').fill(actors[i].password, wait);
      await actor.getByRole('button', { name: button, exact: true }).click();
      await expect(actor.getByText(done)).toBeVisible(wait);
    }
    await page.reload(wait);
    await page.getByRole('link', { name: '自分の給与明細' }).click(wait);
    await expect(amount(page)).toBeVisible(wait);
    await page.getByRole('button', { name: '明細を表示' }).click(wait);
    await expect(amount(page)).toBeVisible(wait);
    await issue.goto(path, wait);
    await issue.getByRole('button', { name: 'CSVを発行' }).click(wait);
    await expect(issue.getByText(/CSVを発行しました。/)).toBeVisible(wait);
    await retrieve.goto(path, wait);
    const file = retrieve.waitForEvent('download', wait);
    await retrieve.getByRole('button', { name: '発行済みCSVを取得' }).click(wait);
    const download = await file;
    expect(download.suggestedFilename()).toBe('care-record-statement.csv');
    const csv = readFileSync(await download.path(), 'utf8').trimEnd().split('\r\n');
    expect(csv).toHaveLength(2);
    expect(csv[0]).toBe('document_kind,record_id,seal_version,worked_seconds,overtime_seconds,gross_yen');
    const [kind, record, seal, ...cells] = csv[1].split(',');
    expect(kind).toBe('ordinary-calculation-nonpayment-v2');
    expect(record).toMatch(/^[a-f0-9-]{36}$/);
    expect(seal).toMatch(/^[1-9]\d*$/);
    expect(cells).toEqual([String(seconds), String(overtime), String(gross)]);
    await expect(retrieve.getByText('CSVを取得しました。確定明細ID ' + record)).toBeVisible(wait);
    const count = fixture(worker.orgName,`
      select count(distinct d.statement_id),count(e.event_id),count(distinct e.actor_id),count(e.publication)
       from private.attendance_v2_statements d join private.attendance_v2_statement_events e using(statement_id)
       where d.organization_id=:'office';`);
    expect(count).toBe('1|6|5|1');
    if (!x10) return;
    // A new protected quantity is admitted for review. No prior approval is
    // reused to update a statement, and the original file remains intact.
    const offer = fixture(worker.orgName, statementSql('correction'));
    expect(offer).toMatch(/^[a-f0-9-]{36}$/);
    for (const [i, button] of ['本人確認して提案', '本人確認して独立確認'].entries()) {
      const actor = pages[i];
      await actor.goto(launch + '/admin/multirate-offers/' + offer, wait);
      await expect(actor.getByText(/数量 86（件）/)).toBeVisible(wait);
      await actor.getByLabel('現在のパスワード').fill(actors[i].password);
      await actor.getByRole('button', { name: button, exact: true }).click();
      await expect(actor.getByText(/根拠の確認を記録しました。/)).toBeVisible(wait);
    }
    // Approved successor material must not hide the released statement before its replacement exists.
    await page.reload(wait);
    await expect(amount(page)).toBeVisible(wait);
    const revised = (owner: Page) => owner.getByRole('heading', { name: '控除前の総支給額 306,350円', exact: true });
    await review.goto(path, wait);
    await expect(revised(review)).toBeVisible(wait);
    await expect(review.getByText(/発行版との差額 \+200円/)).toBeVisible();
    await review.getByRole('button', { name: '訂正明細を作成' }).click();
    await expect(review.getByText(/明細を作成しました。/)).toBeVisible(wait);
    await page.reload(wait);
    await expect(amount(page)).toBeVisible(wait);
    await expect(page.getByText(/以前の公開版です。/)).toBeVisible();
    await expect(revised(page)).toHaveCount(0);
    for (const [i, button, done] of [
      [0, '訂正内容と差額を確認', /算定根拠を確認しました。/],
      [1, '旧確定版を解除して再確定', /総支給額を確定しました。/],
      [2, '訂正版の発行を承認して本人に公開', /本人にこの明細を公開しました。/],
    ] as const) {
      const actor = pages[i];
      await actor.goto(path, wait);
      await expect(revised(actor)).toBeVisible(wait);
      await actor.getByLabel('現在のパスワード').fill(actors[i].password);
      await actor.getByRole('button', { name: button, exact: true }).click();
      await expect(actor.getByText(done)).toBeVisible(wait);
    }
    await page.reload(wait);
    await expect(revised(page)).toBeVisible(wait);
    await expect(page.getByText(/以前の公開版です。/)).toHaveCount(0);
    await issue.goto(path, wait);
    await issue.getByRole('button', { name: '訂正版のCSVを発行' }).click(wait);
    await expect(issue.getByText(/CSVを発行しました。/)).toBeVisible(wait);
    await retrieve.goto(path, wait);
    const adjustment = retrieve.waitForEvent('download', wait);
    await retrieve.getByRole('button', { name: '訂正後のCSVを取得' }).click(wait);
    const adjusted = await adjustment;
    expect(adjusted.suggestedFilename()).toBe('care-record-adjustment.csv');
    const incremental = readFileSync(await adjusted.path(),'utf8').trimEnd().split('\r\n');
    expect(incremental).toHaveLength(2);
    expect(incremental[0]).toBe('document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference');
    const [format, before, after, ...delta] = incremental[1].split(',');
    expect(format).toBe('ordinary-adjustment-nonpayment-v1');
    expect(before).toBe(record);
    expect(after).not.toBe(record);
    expect(delta).toEqual(['0', '200']);
    const history = fixture(worker.orgName,`
      select count(distinct d.statement_id),count(e.event_id),count(distinct e.actor_id),count(e.publication),
       count(*) filter(where e.stage='issue' and d.snapshot#>>'{lineage,kind}'='adjustment')
      from private.attendance_v2_statements d join private.attendance_v2_statement_events e using(statement_id)
      where d.organization_id=:'office';`);
    expect(history).toBe('2|12|5|2|1');
  } finally { await Promise.all(pages.map(actor => actor.close())); }
});

test((x10 ? '複合単価' : '単一時給') + 'の連続訂正は独立確認を毎回照合し前回発行分との差額だけを返す', async ({ page }) => {
  test.setTimeout(420_000);
  const worker = generateUser();
  await setupNewOrg(page, worker);
  const result = fixture(worker.orgName, statementMonthSql() + '\n' + statementSql('chain'), [], 360_000);
  expect(result).toBe(x10 ? 'adjustment|400' : 'adjustment|0');
});
