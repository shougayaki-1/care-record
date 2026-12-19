import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import sharp from 'sharp';
import { createServerClient } from '@supabase/ssr';
import { e2eApiPath, e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import type { Database } from '../src/types/database.generated';
import { acceptTerms, clickMenu, generateUser, registerClient, registerStaff, setupNewOrg, signUp } from './helpers';

test.describe.configure({ retries: 0 });
test.use({ timezoneId: 'Asia/Tokyo', trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' });

// Private, isolated fixture only. Do not switch machine mode or create
// credentials here; the pre-approved dedicated test runner must already provide it.
test.skip(process.env.CARE_RECORD_ATTACHMENT_PROOF_LOCAL !== 'true'
  || process.env.CARE_REPORT_IMAGE_WRITER_ENABLED !== 'true',
'専用ライターを用意済みの許可された使い捨て環境に限定する');

async function sealBrowser(context: BrowserContext) {
  await context.route('**/*', route => {
    const requested = new URL(route.request().url());
    return requested.origin === e2eAppOrigin ? route.continue() : route.abort('blockedbyclient');
  });
}

async function inviteReader(page: Page, address: string, readerName: string) {
  const roleName = '合成画像の閲覧者';
  await registerStaff(page, readerName);
  await clickMenu(page, 'アカウント・権限管理');
  await page.getByRole('tab', { name: 'ロール' }).click();
  await page.getByRole('button', { name: 'ロールを作成' }).click();
  const roleDialog = page.getByRole('dialog', { name: '新規ロール作成' });
  await roleDialog.getByLabel('ロール名').fill(roleName);
  const recordRow = roleDialog.getByRole('row', { name: /^記録/ });
  const recordControls = await recordRow.isVisible()
    ? recordRow : roleDialog.getByRole('heading', { name: '記録' }).locator('..');
  await recordControls.getByRole('button', { name: '全体' }).first().click();
  await roleDialog.getByRole('button', { name: '作成', exact: true }).click();
  await expect(page.getByText('ロールを作成しました')).toBeVisible();
  await page.getByRole('tab', { name: 'アカウント' }).click();
  await page.getByRole('button', { name: '新しい人を招待' }).click();
  const invite = page.getByRole('dialog', { name: '新しいアカウントの招待' });
  await invite.getByText(roleName).click();
  await invite.getByLabel('招待する人の名前').fill(readerName);
  await invite.getByLabel('招待先メールアドレス').fill(address);
  await invite.getByLabel('スタッフ名簿との紐付け').click();
  await page.getByRole('option', { name: readerName }).click();
  await invite.getByRole('button', { name: '招待リンクを発行' }).click();
  const inviteUrl = new URL(await invite.locator('input[value^="http"]').inputValue());
  if (inviteUrl.origin !== e2eAppOrigin || inviteUrl.pathname !== '/join') throw new Error('Invalid local invite.');
  await invite.getByRole('button', { name: '閉じる' }).click();
  return inviteUrl;
}

async function acceptReader(page: Page, invite: URL, user: ReturnType<typeof generateUser>) {
  await page.goto(invite.href);
  await page.getByRole('button', { name: '新規登録して参加' }).click();
  await signUp(page, user.email, user.password);
  await acceptTerms(page);
  const welcome = page.getByText('ようこそ！');
  const joinHeading = page.getByRole('heading', { name: '事業所に参加' });
  await expect(welcome.or(joinHeading).first()).toBeVisible({ timeout: 30_000 });
  if (await welcome.isVisible()) {
    await page.getByLabel('氏名').fill(user.name);
    await page.getByRole('button', { name: '次へ進む' }).click();
  }
  await expect(joinHeading).toBeVisible();
  await page.getByRole('button', { name: '参加する' }).click();
  await page.waitForURL('**/app/record', { timeout: 30_000 });
}

async function ordinaryApi(page: Page, expectedEmail: string) {
  const endpoint = `${e2eAppOrigin}${e2eApiPath}`;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (process.env.E2E_TEST_ENV !== 'true' || process.env.APP_ENV !== 'test'
    || process.env.NEXT_PUBLIC_SUPABASE_URL !== endpoint || !anonKey) {
    throw new Error('This test requires the runner-controlled loopback Supabase endpoint.');
  }

  // Reuse this test's already signed-in local session with the standard SSR
  // adapter. Do not create an admin session, change session state, or log cookies.
  const storageIssueStatuses: number[] = [];
  const fetchAuthenticated = async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = new URL(input instanceof Request ? input.url : input);
    if (target.origin !== e2eAppOrigin || !target.pathname.startsWith(`${e2eApiPath}/`) || target.username || target.password) {
      throw new Error('A request outside the disposable Supabase rewrite was blocked.');
    }
    const response = await fetch(input, { ...init, redirect: 'error', signal: init?.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000) });
    if (target.pathname.startsWith(`${e2eApiPath}/storage/v1/object/sign/report-images/`)
      && (init?.method ?? (input instanceof Request ? input.method : 'GET')) === 'POST') {
      storageIssueStatuses.push(response.status);
    }
    return response;
  };
  const api = createServerClient<Database>(endpoint, anonKey, {
    cookies: {
      getAll: async () => page.context().cookies(e2eAppOrigin),
      setAll: () => { throw new Error('This comparison must not change the browser session.'); },
    },
    global: { fetch: fetchAuthenticated },
  });

  const identity = await api.auth.getUser();
  expect(Boolean(identity.error), 'owner must still have a genuine session').toBe(false);
  expect(identity.data.user?.email).toBe(expectedEmail);
  const actorId = identity.data.user?.id;
  if (!actorId) throw new Error('The fixture must have a stable authenticated identity.');
  return { api, actorId, fetchAuthenticated, storageIssueStatuses };
}

type FixtureApi = Awaited<ReturnType<typeof ordinaryApi>>['api'];

async function fixtureClient(api: FixtureApi, clientName: string) {
  const client = await api.from('clients').select('id, organization_id').eq('name', clientName).single();
  expect(client.error?.code ?? null, 'read the fixture client through normal REST').toBeNull();
  const orgId = client.data?.organization_id;
  const clientId = client.data?.id;
  if (!orgId || !clientId) throw new Error('The visible fixture client must identify its organization.');

  return { orgId, clientId };
}

async function localDate(page: Page) {
  return await page.evaluate(() => {
    const date = new Date();
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  });
}

test('承認待ち合成記録の添付から読戻し・脱退後の署名URL期限までを確認する', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await sealBrowser(page.context());
  const owner = generateUser();
  const name = '記録変更の合成利用者';
  await setupNewOrg(page, owner);
  await registerStaff(page, owner.name, owner.email);
  await registerClient(page, name);
  const { api, fetchAuthenticated } = await ordinaryApi(page, owner.email);
  const { orgId, clientId } = await fixtureClient(api, name);
  const reader = generateUser();
  const invite = await inviteReader(page, reader.email, reader.name);
  const date = await localDate(page);

  await clickMenu(page, '記録を作成');
  await page.getByText(`${name} 様`, { exact: true }).click();
  await expect(page.getByRole('heading', { name: `${name} 様` })).toBeVisible();
  await page.getByLabel('開始日時', { exact: true }).fill(`${date}T08:00`);
  await page.getByLabel('終了日時', { exact: true }).fill(`${date}T09:00`);
  await page.getByLabel('サービス提供').fill('1');
  await page.getByLabel('精算額').fill('0');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await page.getByRole('button', { name: '送信する', exact: true }).click();
  await expect(page.getByText('記録を送信しました')).toBeVisible({ timeout: 20_000 });

  const report = await api.from('reports').select('id, status, end_at').eq('client_id', clientId).single();
  expect(report.error?.code ?? null, 'discover the exact new report through normal REST').toBeNull();
  const reportId = report.data?.id;
  if (!reportId) throw new Error('The fixture report must have a stable ID.');
  expect(report.data?.status).toBe('pending');
  expect(Date.parse(report.data?.end_at ?? '')).toBe(Date.parse(`${date}T09:00:00+09:00`));

  await clickMenu(page, '未承認・差戻し');
  await page.getByRole('button', { name: '詳細', exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('reportId') === reportId);
  await page.getByLabel('終了日時', { exact: true }).fill(`${date}T09:30`);
  await page.getByRole('button', { name: '変更を保存', exact: true }).click();
  await expect(page.getByText('承認待ちのまま変更を保存しました', { exact: true })).toBeVisible({ timeout: 20_000 });
  const edited = await api.from('reports').select('id, status, end_at').eq('id', reportId).single();
  expect(edited.error?.code ?? null, 'read back the edited report via normal REST').toBeNull();
  expect(edited.data?.id).toBe(reportId);
  expect(edited.data?.status).toBe('pending');
  expect(Date.parse(edited.data?.end_at ?? '')).toBe(Date.parse(`${date}T09:30:00+09:00`));

  const fixture = await sharp({ create: { width: 116, height: 52, channels: 3, background: '#26a868' } }).png().toBuffer();
  const attachment = page.locator('input[type=file][accept="image/*"]');
  await expect(attachment).toBeEnabled();
  console.log('[image] one fresh upload submitted');
  await attachment.setInputFiles({ name: 'synthetic-solid.png', mimeType: 'image/png', buffer: fixture });
  await expect(page.getByText('画像をアップロードしました', { exact: true })).toBeVisible({ timeout: 30_000 });

  const image = await api.from('report_images').select('id, report_id, storage_path').eq('report_id', reportId).single();
  expect(image.error?.code ?? null, 'read the published attachment metadata').toBeNull();
  expect(image.data?.report_id).toBe(reportId);
  if (!image.data?.id || !image.data.storage_path) throw new Error('The ordinary upload must produce one attachment.');
  console.log('[image] UI save and exact metadata confirmed');
  const signed = await api.storage.from('report-images').createSignedUrl(image.data.storage_path, 60);
  expect(Boolean(signed.error), 'sign a normal read for the saved synthetic attachment').toBe(false);
  if (!signed.data?.signedUrl) throw new Error('Signing must produce a URL for this attachment.');
  const retrieved = await fetchAuthenticated(signed.data.signedUrl, { cache: 'no-store' });
  expect(retrieved.ok).toBe(true);
  const dimensions = await sharp(Buffer.from(await retrieved.arrayBuffer())).metadata();
  expect([dimensions.format, dimensions.width, dimensions.height]).toEqual(['webp', 116, 52]);

  await page.reload();
  const displayed = page.locator('h6').filter({ hasText: '画像添付' }).locator('..').locator('img');
  await expect.poll(() => displayed.first().evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
    .toEqual([116, 52]);
  console.log('[image] signed read returned WebP 116x52; UI redisplayed after reload');

  const viewerContext = await browser.newContext({ baseURL: e2eAppOrigin, timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' });
  try {
    await sealBrowser(viewerContext);
    const viewer = await viewerContext.newPage();
    await acceptReader(viewer, invite, reader);
    const member = await ordinaryApi(viewer, reader.email);
    const row = await member.api.from('report_images').select('id').eq('report_id', reportId).single();
    expect(row.error?.code ?? null).toBeNull();
    expect(Boolean(row.data?.id === image.data.id), 'member can read same image metadata before leaving').toBe(true);

    const expiresSeconds = 20;
    const issueStarted = Date.now();
    const previouslySigned = await member.api.storage.from('report-images').createSignedUrl(image.data.storage_path, expiresSeconds);
    expect(Boolean(previouslySigned.error), 'ordinary signed issuance while still a member').toBe(false);
    const previousUrl = previouslySigned.data?.signedUrl;
    if (!previousUrl) throw new Error('No synthetic signed URL');
    const original = await member.fetchAuthenticated(previousUrl, { cache: 'no-store' });
    expect(original.ok).toBe(true);
    await original.body?.cancel();

    // Same ordinary membership RPC used by the app's Leave action.
    const left = await member.api.rpc('leave_organization_atomic', { p_org_id: orgId });
    expect(left.error?.code ?? null, 'view-only test member leaves by standard app RPC').toBeNull();
    const after = await member.api.auth.getUser();
    expect(Boolean(after.error), 'session is still genuine after membership changes').toBe(false);
    expect(Boolean(after.data.user?.id === member.actorId), 'same test login after leave').toBe(true);
    const newIssue = await member.api.storage.from('report-images').createSignedUrl(image.data.storage_path, expiresSeconds);
    expect(Boolean(newIssue.error), 'new issuance is denied after membership ends').toBe(true);
    expect(Boolean(newIssue.data?.signedUrl)).toBe(false);
    expect(member.storageIssueStatuses).toHaveLength(2);
    expect([400, 401, 403, 404]).toContain(member.storageIssueStatuses.at(-1));

    expect(Date.now() - issueStarted).toBeLessThan(expiresSeconds * 1_000);
    const oldBeforeExpiry = await member.fetchAuthenticated(previousUrl, { cache: 'no-store' });
    expect(oldBeforeExpiry.ok, 'old capability before its original expiry').toBe(true);
    await oldBeforeExpiry.body?.cancel();
    const waitMs = Math.max(0, issueStarted + (expiresSeconds + 4) * 1000 - Date.now());
    await new Promise(resolve => setTimeout(resolve, waitMs));
    const oldAfterExpiry = await member.fetchAuthenticated(previousUrl, { cache: 'no-store' });
    expect(oldAfterExpiry.ok, 'old capability naturally expires').toBe(false);
    expect(oldAfterExpiry.status).toBeGreaterThanOrEqual(400);
    expect(oldAfterExpiry.status).toBeLessThan(500);
    await oldAfterExpiry.body?.cancel();
    console.log('[image] membership ended; new issuance denied; old URL read before expiry and refused after natural expiry');
  } finally { await viewerContext.close(); }
});
