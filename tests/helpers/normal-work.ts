import { expect, type Page } from '@playwright/test';
import { clickMenu } from '../helpers';
import { dateShift, duration } from '../../src/features/attendance/work/format';

/** All dates are JST. end is the first day outside this employee's period. */
export type WorkCase = {name: string; start: string; end: string; day: string};

async function enter(page: Page, link: '勤怠管理'|'勤怠・給与設定') {
  if (!new URL(page.url()).pathname.startsWith('/app/attendance-v2')) {
    await clickMenu(page,'勤怠・給与');
  }
  await page.getByRole('link',{name:link,exact:true}).click();
}

export async function setupWorkRules(page: Page, c: WorkCase) {
  await enter(page,'勤怠・給与設定');
  await page.getByRole('link',{name:'勤務規則・休日',exact:true}).click();
  await page.getByLabel(/^適用開始日/).fill(c.start);
  for (const [field, option] of [['週の起算日','月曜日'],['週の上限','40時間'],['法定休日','日曜日']]) {
    await page.getByRole('combobox',{name:new RegExp('^'+field)}).click();
    await page.getByRole('option',{name:option,exact:true}).click();
  }
  await page.getByLabel(/^割増月の起算日/).fill('1');
  await page.getByRole('button',{name:'勤務規則を保存',exact:true}).click();
  const saved = page.getByText(new RegExp(c.start+'から.*月曜起算・週40時間'));
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(saved).toBeVisible();
}

export async function openWork(page: Page, c: WorkCase) {
  await enter(page,'勤怠管理');
  await expect(page).toHaveURL(url=>url.pathname==='/app/attendance-v2/work');
  // The shared navigation intentionally preserves staff and period. Exercise
  // the list selection each time, including consecutive visits from payroll.
  if (new URL(page.url()).searchParams.has('staff')) {
    await page.getByRole('button',{name:'職員一覧へ戻る',exact:true}).click();
    await expect(page).toHaveURL(url=>!url.searchParams.has('staff'));
  }
  await page.getByLabel('期間開始',{exact:true}).fill(c.start);
  await page.getByLabel('期間終了（当日を含む）',{exact:true}).fill(dateShift(c.end,-1));
  await page.getByRole('button',{name:'この期間を表示',exact:true}).click();
  await expect(page).toHaveURL(url => url.searchParams.get('start')===c.start && url.searchParams.get('end')===c.end);
  await page.getByLabel('職員名',{exact:true}).fill(c.name);
  await page.getByRole('button',{name:'絞り込む',exact:true}).click();
  await expect(page).toHaveURL(url => !url.searchParams.has('filter'));
  await page.getByRole('button',{name:c.name,exact:true}).click();
  await expect(page.getByRole('heading',{level:1}).filter({hasText:c.name})).toBeVisible();
  await page.getByRole('button',{name:new RegExp('^勤務日 '+c.day+' ')}).click();
  await expect(page).toHaveURL(url => url.searchParams.get('day')===c.day);
}

export async function approveInternal(page: Page, c: WorkCase) {
  await openWork(page,c);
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

export async function sealWork(page: Page, c: WorkCase) {
  await openWork(page,c);
  await page.getByRole('button',{name:'未確認日を選択',exact:true}).click();
  await page.getByRole('button',{name:'選択した日を非勤務にする',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'非勤務を確定',exact:true}).click();
  await expect(page.getByRole('button',{name:'勤務日 '+dateShift(c.end,-1)+' 非勤務',exact:true})).toBeVisible();
  await expect(page.getByTestId('work-total')).toBeVisible();
  await confirmSeal(page,'勤務を締める');
  await page.reload();
  await expect(page.getByText(/^締め済み（第/)).toBeVisible();
}

export async function correctAndResealWork(page: Page,c: WorkCase) {
  await openWork(page,c);
  const total = page.getByTestId('work-total');
  await expect(total).toBeVisible();
  const first = await total.textContent();
  await page.getByLabel(/^開始時刻/).fill('18:00:00');
  await page.getByLabel(/^終了時刻/).fill('18:15:00');
  await page.getByLabel(/^補完・訂正の理由/).fill('合成試験　退勤前の申し送り15分を補完');
  await page.getByRole('button',{name:'勤務を追加',exact:true}).click();
  await expect(total).not.toHaveText(first!);
  await expect(page.getByText(/前回との差.*＋15分/)).toBeVisible();
  await page.getByLabel(/^締め直す理由/).fill('合成試験　申し送りを反映');
  await confirmSeal(page,'訂正後の勤務を締める');
  await page.reload();
  await expect(page.getByText(/^現在の締め/)).toBeVisible();
  await expect(page.getByText(/^過去の締め/)).toBeVisible();
  await expect(page.getByText(/^差分.*＋15分/)).toBeVisible();
}
