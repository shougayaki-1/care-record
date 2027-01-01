import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';

export type PayrollCase = {
  name: string;
  month: string;
  start: string;
  end: string; // exclusive
  effectiveFrom?: string;
  hourlyYen: number;
};

type Published = { revision: number; gross: number; previous?: boolean; difference?: number };
type Exported = { csv: string; recordId: string; amount: number; seconds: number; priorRecordId?: string };
const wait = { timeout: 30_000 };
const yen = (amount: number) => amount.toLocaleString('ja-JP') + '円';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;

function lastDay(c: PayrollCase) {
  const last = new Date(c.end + 'T00:00:00Z');
  last.setUTCDate(last.getUTCDate() - 1);
  return last.toISOString().slice(0, 10);
}

async function navigate(page: Page, ...labels: string[]) {
  if (!new URL(page.url()).pathname.startsWith('/app/attendance-v2')) {
    const menu = page.getByRole('button', { name: 'メニューを開く' });
    const entry = page.getByRole('link', { name: '勤怠・給与', exact: true });
    await expect(menu.or(entry).first()).toBeVisible(wait);
    if (await menu.isVisible()) await menu.click();
    await entry.click();
  }
  for (const label of labels) {
    const link = page.getByRole('link', { name: label, exact: true });
    await expect(link).toBeVisible(wait);
    await link.click();
  }
}

async function choose(page: Page, label: string, name: string, exact = true) {
  await page.getByRole('combobox', { name: new RegExp('^' + label) }).click();
  await page.getByRole('option', { name, exact }).click();
}

export async function configurePayroll(page: Page, c: PayrollCase) {
  await navigate(page, '勤怠・給与設定', '給与設定');
  await expect(page.getByRole('heading', { name: '給与設定', exact: true })).toBeVisible(wait);
  await choose(page, '職員', c.name, false);
  await page.getByLabel('適用開始日').fill(c.effectiveFrom ?? c.start);
  await choose(page, '算定元', 'CareRecordで算定');
  await choose(page, '締日', c.end.endsWith('-01') ? '月末' : Number(lastDay(c).slice(-2)) + '日');
  await choose(page, '給与区分', '時給');
  await page.getByLabel(/^時給（円）/).fill(String(c.hourlyYen));
  await choose(page, '途中入退職', '在籍中の実績で計算');
  await page.getByRole('button', { name: '給与条件を保存' }).click();
  await expect(page.getByText('給与条件を保存しました。')).toBeVisible(wait);
  await expect(page.getByRole('heading', { name: '設定の変更履歴' })).toBeVisible(wait);
  await page.reload();
  await choose(page, '職員', c.name, false);
  await expect(page.getByLabel(/^時給（円）/)).toHaveValue(String(c.hourlyYen), wait);
  await expect(page.getByLabel('適用開始日')).toHaveValue(c.effectiveFrom ?? c.start);
}

export async function openPayroll(page: Page, c: PayrollCase) {
  await navigate(page, '給与管理');
  await expect(page.getByRole('heading', { name: '給与管理', exact: true })).toBeVisible(wait);
  await page.getByLabel('締め月', { exact: true }).fill(c.month);
  await page.getByRole('button', { name: '一覧を再読' }).click();
  await choose(page, '職員', c.name, false);
  const range = c.start + ' ～ ' + lastDay(c);
  await choose(page, '給与期間', range);
  await page.getByRole('button', { name: '計算・履歴', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: c.name + 'の給与' });
  await expect(dialog.getByText('給与期間　' + range)).toBeVisible(wait);
  if (c.effectiveFrom && c.effectiveFrom !== c.start) {
    await expect(dialog.getByText('在籍・適用期間　' + c.effectiveFrom + ' ～ ' + lastDay(c))).toBeVisible(wait);
  }
  return dialog;
}

export async function confirmPayroll(page: Page, c: PayrollCase, revision: number, gross: number) {
  const dialog = await openPayroll(page, c);
  await expect(dialog.getByRole('heading', { name: '控除前の総支給額　' + yen(gross) }).first()).toBeVisible(wait);
  await expect(dialog.getByRole('button', { name: '給与を確定' })).toHaveCount(0);
  await dialog.getByRole('button', { name: '計算結果を確認' }).click();
  await expect(dialog.getByText('確認済み', { exact: true })).toBeVisible(wait);
  await dialog.getByRole('button', { name: '給与を確定' }).click();
  const statement = dialog.getByTestId('salary-version-' + revision);
  await expect(statement).toContainText('非公開', wait);
  await expect(statement).toContainText(yen(gross));
  await expect(dialog.getByTestId(/^salary-version-/)).toHaveCount(revision);
  await dialog.getByRole('button', { name: '一覧へ戻る' }).click();
}

export async function downloadPayroll(page: Page, c: PayrollCase, revision: number, reprint = false): Promise<Exported> {
  const dialog = await openPayroll(page, c);
  const statement = dialog.getByTestId('salary-version-' + revision);
  await expect(statement).toBeVisible(wait);
  const trigger = reprint ? statement.getByRole('button', { name: '第' + revision + '版のCSVを再取得' })
    : dialog.getByRole('button', { name: /^(確定|差額)CSVを取得$/u });
  const [download] = await Promise.all([page.waitForEvent('download', wait), trigger.click()]);
  const csv = await readFile(await download.path(), 'utf8');
  const [heading, line, empty] = csv.split('\r\n');
  expect(empty).toBe('');
  expect(csv.split('\r\n')).toHaveLength(3);
  const cells = line.split(',');
  const adjustment = cells[0] === 'ordinary-adjustment-nonpayment-v1';
  expect(heading).toBe(adjustment
    ? 'document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference'
    : 'document_kind,record_id,seal_version,worked_seconds,overtime_seconds,gross_yen');
  if (!adjustment) expect(cells[0]).toBe('ordinary-calculation-nonpayment-v2');
  expect(cells).toHaveLength(adjustment ? 5 : 6);
  if (adjustment) expect(cells[1]).toMatch(uuid);
  const recordId = cells[adjustment ? 2 : 1];
  expect(recordId).toMatch(uuid);
  await expect(statement).toContainText(recordId, wait);
  await dialog.getByRole('button', { name: '一覧へ戻る' }).click();
  const result = { csv, recordId, amount: Number(cells.at(-1)), seconds: Number(cells[3]) };
  return adjustment ? { ...result, priorRecordId: cells[1] } : result;
}

export async function publishPayroll(page: Page, c: PayrollCase, revision: number) {
  const dialog = await openPayroll(page, c);
  const statement = dialog.getByTestId('salary-version-' + revision);
  await expect(statement).toContainText('非公開', wait);
  await dialog.getByRole('button', { name: '本人に公開', exact: true }).click();
  await expect(dialog.getByText('本人公開済み', { exact: true })).toBeVisible(wait);
  await expect(statement).not.toContainText('非公開');
  await dialog.getByRole('button', { name: '一覧へ戻る' }).click();
}

export async function readOwnPayroll(page: Page, c: PayrollCase, expected: Published[]) {
  await navigate(page, 'マイ勤怠', '自分の給与明細');
  await expect(page.getByRole('heading', { name: '自分の給与明細', exact: true })).toBeVisible(wait);
  await page.getByLabel('締め月で絞り込む', { exact: true }).fill(c.month);
  await page.getByRole('button', { name: '公開明細を再読' }).click();
  if (!expected.length) await expect(page.getByText('公開された給与明細はありません')).toBeVisible(wait);
  await expect(page.getByTestId(/^published-salary-/)).toHaveCount(expected.length, wait);
  for (const item of expected) {
    const card = page.getByTestId('published-salary-' + item.revision);
    await expect(card).toContainText(c.start + ' ～ ' + lastDay(c));
    await expect(card).toContainText('控除前総額　' + yen(item.gross));
    await expect(card).toContainText(item.previous ? '以前の公開版' : '公開済み');
    if (item.difference !== undefined) {
      await expect(card).toContainText('前の公開版との差額　' + (item.difference > 0 ? '+' : '') + yen(item.difference));
    }
  }
  await expect(page.getByRole('button', { name: /給与を確定|本人に公開|CSVを/ })).toHaveCount(0);
}

/** Select two real, visible rows only. Preserve the checked version across
 * the independent manager's correction until the batch reaches its RPCs. */
export async function exercisePayrollBatch(admin: Page, manager: Page, first: PayrollCase, second: PayrollCase) {
  for (const c of [first, second]) {
    const dialog = await openPayroll(admin, c);
    await expect(dialog.getByRole('heading', { name: '控除前の総支給額　' + yen(c.hourlyYen) })).toBeVisible(wait);
    await dialog.getByRole('button', { name: '計算結果を確認' }).click();
    await expect(dialog.getByText('確認済み', { exact: true })).toBeVisible(wait);
    await dialog.getByRole('button', { name: '一覧へ戻る' }).click();
  }

  async function selectBoth(label: string) {
    await choose(admin, '職員', '担当する全職員');
    const choices = admin.getByRole('checkbox', { name: '選択', exact: true });
    await expect(choices).toHaveCount(2, wait);
    await choices.nth(0).click();
    await expect(admin.getByText(new RegExp('^' + label))).toHaveCount(1, wait);
    await choices.nth(1).click();
    await expect(admin.getByText(new RegExp('^' + label))).toHaveCount(2, wait);
    await expect(choices.nth(0)).toBeChecked();
    await expect(choices.nth(1)).toBeChecked();
  }
  async function submitBoth(verb: '確定' | '公開', latest: number) {
    await admin.getByRole('button', { name: '選択した2件を' + verb, exact: true }).click();
    const action = verb === '公開' ? '本人に公開' : '確定';
    const confirm = admin.getByRole('dialog', { name: '2件を' + action + 'しますか' });
    await expect(confirm).toContainText(first.name);
    await expect(confirm).toContainText(second.name);
    await expect(confirm).toContainText(yen(first.hourlyYen));
    await expect(confirm).toContainText(yen(latest));
    await confirm.getByRole('button', { name: action + 'する', exact: true }).click();
  }

  await selectBoth('確定対象');
  const revised = second.hourlyYen + 300;
  await manager.reload();
  await navigate(manager, '勤怠・給与設定', '給与設定');
  await choose(manager, '職員', second.name, false);
  await expect(manager.getByText(first.name, { exact: true })).toHaveCount(0);
  const wage = manager.getByLabel(/^時給（円）/);
  await expect(wage).toHaveValue(String(second.hourlyYen));
  await wage.fill(String(revised));
  await manager.getByLabel(/^変更理由/).fill('合成試験　当月の契約書に合わせて時給を訂正');
  await manager.getByRole('button', { name: '給与条件を保存' }).click();
  await expect(manager.getByText('給与条件を保存しました。')).toBeVisible(wait);
  await manager.reload();
  await choose(manager, '職員', second.name, false);
  await expect(wage).toHaveValue(String(revised));

  await submitBoth('確定', second.hourlyYen);
  await expect(admin.getByText('確定しました。', { exact: true })).toHaveCount(1, wait);
  await expect(admin.getByText('根拠または状態が変わりました。最新の内容を確認してください。')).toHaveCount(1, wait);
  await admin.reload();
  const unaffected = await openPayroll(admin, first);
  await expect(unaffected.getByTestId('salary-version-1')).toContainText(yen(first.hourlyYen));
  await expect(unaffected.getByTestId('salary-version-1')).toContainText('非公開');
  await unaffected.getByRole('button', { name: '一覧へ戻る' }).click();
  const corrected = await openPayroll(admin, second);
  await expect(corrected.getByRole('heading', { name: '控除前の総支給額　' + yen(revised) })).toBeVisible(wait);
  await expect(corrected.getByTestId(/^salary-version-/)).toHaveCount(0);
  await expect(corrected.getByRole('button', { name: '計算結果を確認' })).toBeVisible();
  await corrected.getByRole('button', { name: '一覧へ戻る' }).click();
  await confirmPayroll(admin, second, 1, revised);

  await selectBoth('公開対象');
  await submitBoth('公開', revised);
  await expect(admin.getByText('本人に公開しました。', { exact: true })).toHaveCount(2, wait);
  await readOwnPayroll(admin, first, [{ revision: 1, gross: first.hourlyYen }]);
  await readOwnPayroll(manager, second, [{ revision: 1, gross: revised }]);
}
