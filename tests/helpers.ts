import { Page, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

export const generateUser = () => {
  const id = randomUUID().slice(0, 8);
  return {
    email: `user${id}@example.com`,
    password: 'Test!1234',
    name: `User ${id}`,
    orgName: `Org ${id}`
  };
};

/** 新規登録後、セットアップ操作の前に利用規約への同意を完了する。 */
export const acceptTerms = async (page: Page) => {
  const dialog = page.getByRole('dialog', { name: '利用規約への同意' });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: '同意してサービスを利用する' }).click();
  await expect(dialog).toBeHidden();
};

/** 新規登録タブからアカウントを作成し、/setup へ遷移するまで待つ */
export const signUp = async (page: Page, email: string, password: string) => {
  await page.getByRole('tab', { name: '新規登録' }).click();
  await page.getByLabel('メールアドレス').fill(email);
  await page.getByLabel('パスワード').fill(password);
  await page.getByRole('button', { name: 'アカウントを作成' }).click();
  await expect(page).toHaveURL(/\/setup(?:\?|$)/, { timeout: 30000 });
};

export const setupNewOrg = async (page: Page, user: ReturnType<typeof generateUser>) => {
  await page.goto('/?next=/setup');
  await signUp(page, user.email, user.password);
  await acceptTerms(page);

  // handle_new_user トリガーで profiles.name にメールアドレスが入るため、
  // 通常「ようこそ！」(氏名入力) はスキップされて「事業所の設定」から始まる。
  const welcome = page.getByText('ようこそ！');
  const choice = page.getByText('事業所の設定');
  await expect(welcome.or(choice).first()).toBeVisible({ timeout: 30000 });
  if (await welcome.isVisible()) {
    await page.getByLabel('氏名').fill(user.name);
    await page.getByRole('button', { name: '次へ進む' }).click();
    await expect(choice).toBeVisible();
  }

  await page.getByText('新しい事業所を作成する').click();
  await expect(page.getByText('事業所の作成')).toBeVisible();
  await page.getByLabel('事業所名').fill(user.orgName);
  await page.getByRole('button', { name: '作成して開始' }).click();

  // fixture もアプリ自身の所属解決と遷移を検証する。
  // 再試行や強制遷移で認証・所属の不具合を隠さない。
  const organizationSelector = page.getByRole('button', { name: user.orgName });
  await expect(page).toHaveURL(/\/app\/record$/, { timeout: 30000 });
  await expect(organizationSelector).toBeVisible({ timeout: 15000 });
};

// サイドバーのメニューをクリックするヘルパー（モバイル対応）
export const clickMenu = async (page: Page, name: string) => {
  const menuButton = page.getByRole('button', { name: 'メニューを開く' });
  const views: Record<string, string> = {
    'スタッフ(名簿)管理': '職員',
    'アカウント・権限管理': 'アカウント',
    'ロール・権限': 'ロール・権限',
  };
  const view = views[name];
  const settings = name === '事業所設定' || name === '勤怠・給与設定';
  const link = page.getByRole('navigation', { name: '業務メニュー' })
    .getByRole('link', { name: view ? '職員・アカウント管理' : settings ? '設定' : name, exact: true });
  // The closing dialog can still hide both navigation variants from the
  // accessibility tree. Wait for its exit before choosing the mobile path.
  await expect(menuButton.or(link).first()).toBeVisible({ timeout: 30_000 });
  if (await menuButton.isVisible()) {
    await menuButton.click();
  }
  const href = await link.getAttribute('href');
  await link.click();
  if (href?.startsWith('/')) {
    await expect(page).toHaveURL(url => `${url.pathname}${url.search}` === href, { timeout: 30_000 });
  }
  if (settings) {
    const attendanceSettings = '/app/attendance-v2/settings';
    if (name === '事業所設定') {
      expect(href).toBe('/app/settings');
      await expect(page).toHaveURL(url => url.pathname === '/app/settings');
    } else {
      // An organization manager opens the common settings entrance first;
      // specialist-only accounts must land directly in their allowed editor.
      expect(href).toMatch(/^\/app\/(settings|attendance-v2\/settings)$/);
      if (href === '/app/settings') {
        const target = page.getByRole('main').getByRole('link', { name: '勤怠・給与設定', exact: true });
        await expect(target).toBeVisible();
        await expect(target).toHaveAttribute('href', attendanceSettings);
        await target.click();
      }
      await expect(page).toHaveURL(url => url.pathname === attendanceSettings);
    }
  }
  if (view) {
    const target = page.getByRole('navigation', { name: '職員・アカウント管理', exact: true })
      .getByRole('link', { name: view, exact: true });
    await expect(target).toBeVisible();
    const destination = await target.getAttribute('href');
    expect(destination).toMatch(/^\/app\/(staff|accounts|settings\/roles)$/);
    if (await target.getAttribute('aria-current') !== 'page') {
      await target.click();
    }
    await expect(target).toHaveAttribute('aria-current', 'page');
    await expect(page).toHaveURL(url => url.pathname === destination, { timeout: 30_000 });
  }
};

/** ヘッダーのアカウントメニューからログアウトし、ログイン画面へ戻るまで待つ */
export const logout = async (page: Page) => {
  await page.getByRole('button', { name: 'アカウント', exact: true }).click();
  await page.getByRole('menuitem', { name: 'ログアウト' }).click();
  await expect(page.getByRole('button', { name: 'ログイン', exact: true })).toBeVisible({ timeout: 20000 });
};

/** ログイン画面から既存アカウントでログインし、記録作成ページに入るまで待つ */
export const login = async (page: Page, email: string, password: string) => {
  await page.getByLabel('メールアドレス').fill(email);
  await page.getByLabel('パスワード').fill(password);
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/record$/, { timeout: 30000 });
};

/**
 * 利用者を新規登録する。
 * 登録成功でアプリは詳細設定ページ(/app/clients/{id}?setup=1)へ自動遷移する。
 */
export const registerClient = async (page: Page, name: string) => {
  await clickMenu(page, '利用者管理');
  await expect(page.getByRole('heading', { name: '利用者管理' })).toBeVisible();
  await page.getByRole('button', { name: '新規登録' }).click();
  await page.getByLabel('利用者氏名').fill(name);
  await page.getByRole('button', { name: '登録', exact: true }).click();
  await expect(page.getByText(`${name} 様`)).toBeVisible();
};

/** スタッフ(名簿)管理でスタッフを追加する。accountLabel を渡すとアカウント紐付けも行う */
export const registerStaff = async (page: Page, staffName: string, accountLabel?: string) => {
  await clickMenu(page, 'スタッフ(名簿)管理');
  await expect(page.getByText('現場スタッフ名簿')).toBeVisible();
  await page.getByRole('button', { name: 'スタッフを追加' }).click();
  const dialog = page.getByRole('dialog', { name: 'スタッフの追加' });
  await dialog.getByLabel('スタッフ名 (表示用)').fill(staffName);
  if (accountLabel) {
    await dialog.getByLabel('紐付けるアカウント (任意)').click();
    await page.getByRole('option', { name: accountLabel }).click();
  }
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(staffName).filter({ visible: true }).first()).toBeVisible({ timeout: 15000 });
};
