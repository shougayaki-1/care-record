import { expect, type Page } from '@playwright/test';
import { clickMenu } from '../helpers';
import { dateShift, duration, shortDate } from '../../src/features/attendance/work/format';

/** All dates are JST. end is the first day outside this employee's period. */
export type WorkCase = {name: string; start: string; end: string; day: string};

// Desktop uses the global navigation; phones open the same menu via the
// drawer. The secondary attendance menu is no longer present on desktop.
export async function openAttendanceSettings(page: Page, tab: '運用'|'勤務規則'|'休日・休暇・上限'|'給与条件') {
  await clickMenu(page, '勤怠・給与設定');
  const choice = page.getByRole('button', { name: tab, exact: true });
  const back = page.getByRole('button', { name: '設定へ戻る', exact: true });
  await expect(choice.or(back).first()).toBeVisible();
  if (await back.isVisible()) await back.click();
  await choice.click();
  await expect(back).toBeVisible();
}

export async function openDateRange(page: Page) {
  // Explicit custom date ranges are tucked under a single disclosure.
  const summary = page.locator('summary').filter({ hasText: /^期間を指定/ });
  await expect(summary).toBeVisible();
  if (await summary.locator('..').getAttribute('open') === null) await summary.click();
  await expect(page.getByLabel('期間開始', { exact: true })).toBeVisible();
}

// Open optional operations through their visible disclosure, not hidden DOM.
export async function openWorkDisclosure(page: Page, label: string | RegExp) {
  const summary = page.locator('summary').filter({ hasText: typeof label === 'string' ? new RegExp('^' + label + '$') : label });
  await expect(summary).toBeVisible();
  const section = summary.locator('..');
  if (await section.getAttribute('open') === null) await summary.click();
  await expect(section).toHaveAttribute('open', '');
  return section;
}

export async function setupWorkRules(page: Page, c: WorkCase) {
  await openAttendanceSettings(page, '勤務規則');
  const start = page.getByLabel(/^適用開始日/).filter({ visible: true });
  const edit = page.getByRole('button', { name: '勤務規則を改定・訂正', exact: true });
  await expect(edit.or(start).first()).toBeVisible();
  if (await edit.isVisible()) await edit.click();
  await start.fill(c.start);
  for (const [field, option] of [['週の起算日','月曜日'],['週の上限','40時間'],['法定休日','日曜日']]) {
    await page.getByRole('combobox',{name:new RegExp('^'+field)}).click();
    await page.getByRole('option',{name:option,exact:true}).click();
  }
  await page.getByLabel(/^割増月の起算日/).fill('1');
  await page.getByRole('button',{name:'勤務規則を保存',exact:true}).click();
  const history = await openWorkDisclosure(page, /^勤務規則の登録履歴（/);
  const saved = history.getByText(new RegExp(c.start+'から.*月曜起算・週40時間'));
  await expect(saved).toBeVisible();
  await page.reload();
  await openWorkDisclosure(page, /^勤務規則の登録履歴（/);
  await expect(saved).toBeVisible();
}

// Separate the ordinary lookup purpose from a period-closing operation.
export async function chooseWorkMode(page: Page, mode: '日々の確認'|'期間締め'|'勤務実績') {
  const tab = page.getByRole('tab', { name: mode, exact: true });
  await expect(tab).toBeVisible();
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

export async function chooseWorkDay(page: Page, day: string) {
  if (new URL(page.url()).pathname === '/app/attendance-v2/work') await chooseWorkMode(page, '勤務実績');
  const button = page.getByRole('button',{name:new RegExp('^勤務日 '+day+' ')});
  await button.click();
  await expect(page).toHaveURL(url => url.searchParams.get('day') === day);
  await expect(button).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('heading',{name:shortDate(day)+'の勤務',exact:true})).toBeVisible();
}

export async function openWork(page: Page, c: WorkCase) {
  await clickMenu(page,'勤怠管理');
  await expect(page).toHaveURL(url=>url.pathname==='/app/attendance-v2/work');
  await chooseWorkMode(page, '勤務実績');
  // The shared navigation intentionally preserves staff and period. Exercise
  // the list selection each time, including consecutive visits from payroll.
  if (new URL(page.url()).searchParams.has('staff')) {
    await page.getByRole('button',{name:'職員一覧へ戻る',exact:true}).click();
    await expect(page).toHaveURL(url=>!url.searchParams.has('staff'));
  }
  await openDateRange(page);
  await page.getByLabel('期間開始',{exact:true}).fill(c.start);
  await page.getByLabel('期間終了（当日を含む）',{exact:true}).fill(dateShift(c.end,-1));
  await page.getByRole('button',{name:'この期間を表示',exact:true}).click();
  await expect(page).toHaveURL(url => url.searchParams.get('start')===c.start && url.searchParams.get('end')===c.end);
  await page.getByLabel('職員名',{exact:true}).fill(c.name);
  await page.getByRole('button',{name:'絞り込む',exact:true}).click();
  await expect(page).toHaveURL(url => !url.searchParams.has('filter'));
  await page.getByRole('button',{name:c.name,exact:true}).click();
  await expect(page.getByRole('heading',{level:1}).filter({hasText:c.name})).toBeVisible();
  await chooseWorkDay(page,c.day);
}

export async function approveInternal(page: Page, c: WorkCase, fromDaily = false) {
  if (fromDaily) {
    // In the representative daily workflow the previous read has already
    // selected the same employee and range. Review the actual task, rather
    // than using the employee-search surface to bypass the task list.
    await chooseWorkMode(page, '日々の確認');
    await page.getByRole('button', { name: '対応事項へ戻る', exact: true }).click();
    await page.getByRole('list', { name: '対応事項', exact: true }).getByRole('button', {
      name: new RegExp('^' + c.name + ' ' + c.day + ' '),
    }).click();
    await expect(page).toHaveURL(url => url.searchParams.get('day') === c.day);
  } else {
    await openWork(page,c);
  }
  const record = page.getByTestId('internal-review').filter({hasText:c.name});
  await expect(record).toContainText('承認待ち');
  await record.getByRole('button',{name:'内勤を承認',exact:true}).click();
  await expect(record).toContainText('承認済み');
  await page.reload();
  await expect(record).toContainText('承認済み');
  await expect(page.getByTestId('day-worked')).toContainText('実働');
}

export async function verifyWorkSeconds(page: Page, c: WorkCase, seconds: number, state: 'ready'|'pending' = 'ready') {
  await openWork(page,c);
  const worked = page.getByTestId('day-worked');
  const expected = (state==='pending' ? '反映済み ' : '実働 ')+duration(seconds);
  await expect(worked).toHaveText(expected);
  await page.reload();
  await expect(worked).toHaveText(expected);
}

async function confirmSeal(page: Page, action: string) {
  await page.getByRole('button',{name:action,exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'締めを確定',exact:true}).click();
  await expect(page.getByText(/^締め済み（第/)).toBeVisible();
}

export async function confirmNonworkDays(page: Page, c: WorkCase) {
  await openWork(page,c);
  await page.getByRole('button',{name:'未確認日を選択',exact:true}).click();
  await page.getByRole('button',{name:'選択した日を非勤務にする',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'非勤務を確定',exact:true}).click();
  await expect(page.getByRole('button',{name:'勤務日 '+dateShift(c.end,-1)+' 非勤務',exact:true})).toBeVisible();
}

export async function sealWork(page: Page, c: WorkCase) {
  await confirmNonworkDays(page,c);
  await chooseWorkMode(page, '期間締め');
  await expect(page.getByTestId('work-total')).toBeVisible();
  await confirmSeal(page,'勤務を締める');
  await page.reload();
  await expect(page.getByText(/^締め済み（第/)).toBeVisible();
}

export async function correctAndResealWork(page: Page,c: WorkCase) {
  await openWork(page,c);
  await chooseWorkMode(page, '期間締め');
  const total = page.getByTestId('work-total');
  await expect(total).toBeVisible();
  const first = await total.textContent();
  await chooseWorkDay(page, c.day);
  await openWorkDisclosure(page, '勤務の補完・訂正');
  await page.getByLabel(/^開始時刻/).fill('18:00:00');
  await page.getByLabel(/^終了時刻/).fill('18:15:00');
  await page.getByLabel(/^補完・訂正の理由/).fill('合成試験　退勤前の申し送り15分を補完');
  await page.getByRole('button',{name:'勤務を追加',exact:true}).click();
  await chooseWorkMode(page, '期間締め');
  await expect(total).not.toHaveText(first!);
  await expect(page.getByText(/前回との差.*＋15分/)).toBeVisible();
  await page.getByLabel(/^締め直す理由/).fill('合成試験　申し送りを反映');
  await confirmSeal(page,'訂正後の勤務を締める');
  await page.reload();
  await expect(page.getByText(/^現在の締め/)).toBeVisible();
  await expect(page.getByText(/^過去の締め/)).toBeVisible();
  await openWorkDisclosure(page, /^現在の締め/);
  await expect(page.getByText(/^差分.*＋15分/)).toBeVisible();
}

/** Two independently authenticated users, one past day without a source or schedule. */
export async function exerciseNonworkCorrection(admin: Page, employee: Page, c: WorkCase) {
  const wait = {timeout:30_000};
  const decision = (page:Page,state:string) => page.getByRole('group',{name:'非勤務の訂正 '+state,exact:true});
  const day = (page:Page,state:string) => page.getByRole('button',{name:'勤務日 '+c.day+' '+state,exact:true});
  const corrected = '合成試験　終了時刻を11時15分に訂正';
  for (const page of [admin,employee]) {
    if (new URL(page.url()).pathname!=='/app/record') await page.goto('/app/record');
    await expect(page.getByRole('button',{name:'メニューを開く'}).or(
      page.getByRole('link',{name:/^(マイ勤怠|勤怠管理)$/})).first()).toBeVisible(wait);
  }
  await openWork(admin,c);
  await expect(day(admin,'未確認')).toBeVisible(wait);
  await openWorkDisclosure(admin, '勤務がなかった日を確定');
  await admin.getByRole('button',{name:'この日を非勤務にする',exact:true}).click();
  await expect(day(admin,'非勤務')).toBeVisible(wait);

  await clickMenu(employee,'マイ勤怠');
  await expect(employee.getByRole('link',{name:'自分の勤務',exact:true})).toHaveAttribute('aria-current','page');
  await openDateRange(employee);
  await employee.getByLabel('期間開始',{exact:true}).fill(c.start);
  await employee.getByLabel('期間終了（当日を含む）',{exact:true}).fill(dateShift(c.end,-1));
  await employee.getByRole('button',{name:'この期間を表示',exact:true}).click();
  await expect(employee).toHaveURL(url=>url.searchParams.get('start')===c.start && url.searchParams.get('end')===c.end);
  await day(employee,'非勤務').click();
  await expect(employee.getByRole('heading',{level:1}).filter({hasText:c.name})).toBeVisible(wait);
  await employee.getByLabel(/^開始時刻/).fill('10:00:00');
  await employee.getByLabel(/^終了時刻/).fill('11:00:00');
  await employee.getByLabel(/^補完・訂正の理由/).fill('合成試験　勤務の申告漏れ');
  await employee.getByRole('button',{name:'非勤務の訂正を申請',exact:true}).click();
  await expect(decision(employee,'承認待ち')).toContainText('10:00〜11:00',wait);
  await expect(decision(employee,'承認待ち').getByRole('button',{name:'申請を承認'})).toHaveCount(0);

  await admin.reload();
  const pending = decision(admin,'承認待ち');
  await expect(pending).toContainText('合成試験　勤務の申告漏れ',wait);
  await pending.getByRole('button',{name:'差戻し',exact:true}).click();
  await pending.getByLabel(/^差戻しの理由/).fill('合成試験　終了時刻を再確認');
  await pending.getByRole('button',{name:'差し戻す',exact:true}).click();
  await expect(day(admin,'非勤務')).toBeVisible(wait);

  await employee.reload();
  const returned = decision(employee,'差戻し');
  await expect(returned).toContainText('合成試験　終了時刻を再確認',wait);
  await expect(employee.getByTestId('day-worked')).toHaveText('実働 0分');
  await returned.getByRole('button',{name:'申請を直す',exact:true}).click();
  await returned.getByLabel(/^終了時刻/).fill('11:15:00');
  await returned.getByLabel(/^補完・訂正の理由/).fill(corrected);
  await returned.getByRole('button',{name:'訂正して再申請',exact:true}).click();
  await expect(decision(employee,'承認待ち')).toContainText(corrected,wait);

  await admin.reload();
  await expect(pending).toContainText('10:00〜11:15',wait);
  await expect(pending).toContainText(corrected);
  await pending.getByRole('button',{name:'申請を承認',exact:true}).click();
  await expect(day(admin,'確認済み')).toBeVisible(wait);
  for (const page of [admin,employee]) {
    await page.reload();
    await expect(day(page,'確認済み')).toBeVisible(wait);
    await expect(page.getByTestId('day-worked')).toHaveText('実働 1時間15分');
    await expect(page.getByText(/提供\s*0分\s+内勤\s*0分\s+補完\s*1時間15分/)).toBeVisible();
    await openWorkDisclosure(page, '申請・打刻・訂正履歴');
    await expect(decision(page,'確認済み')).toContainText('10:00〜11:15');
    await expect(page.getByRole('group',{name:'非勤務 取消済み',exact:true})).toContainText(corrected);
    await expect(decision(page,'承認待ち')).toHaveCount(0);
  }
}
