import { writeFileSync } from 'node:fs';
import { test, expect, type Locator } from '@playwright/test';
import { clickMenu, generateUser, registerClient, registerStaff, setupNewOrg } from './helpers';
import { sampleModes, saveEndFrame, startSample } from './recordSaveSampling';

async function checkActions(actions: Locator) {
  await expect(actions).toBeVisible();
  const result = await actions.evaluate((row) => {
    const buttons = Array.from(row.querySelectorAll('button'));
    const labels = buttons.flatMap((button) => Array.from(button.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()).map((node) => {
      const range = document.createRange(); range.selectNodeContents(node);
      return new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
    }));
    row.scrollLeft = 0;
    const firstReachable = buttons[0].getBoundingClientRect().left >= row.getBoundingClientRect().left - 1;
    row.scrollLeft = row.scrollWidth;
    const lastReachable = buttons.at(-1)!.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1;
    row.scrollLeft = 0;
    return { labels, firstReachable, lastReachable };
  });
  expect(result.labels.every((lines) => lines === 1)).toBe(true);
  expect(result.firstReachable && result.lastReachable).toBe(true);
}

test('通常記録で共通ヘッダーと狭幅フォームを利用する', async ({ page }) => {
  test.slow();
  const user = generateUser();
  await setupNewOrg(page, user);
  await registerStaff(page, user.name, user.email);
  await registerClient(page, 'UI確認 利用者');

  await clickMenu(page, '記録を作成');
  await page.getByText('UI確認 利用者 様').click();
  // The client card already has this heading while navigation is in flight.
  // Wait for the actual record route and its actions before resizing the page.
  await expect(page).toHaveURL(/\/app\/record\/[^/?]+(?:\?.*)?$/, { timeout: 30000 });
  await expect(page.getByRole('group', { name: '記録操作' })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('heading', { name: 'UI確認 利用者 様' })).toBeVisible();
  for (const width of [240, 320, 375, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await checkActions(page.getByRole('group', { name: '記録操作' }));
    for (const label of ['開始日時', '終了日時']) {
      const input = page.getByLabel(label, { exact: true });
      await expect(input).toBeVisible();
      const bounds = await input.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    }
  }

});

test.describe('提供記録入力の暫定ベースライン', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });

  for (const mode of sampleModes()) test('通常提供記録の新規入力から送信までを計測する (#282)' + (mode ? ' ' + mode : ''), async ({ page, isMobile }, testInfo) => {
    if (mode) test.setTimeout(300_000);
    else test.slow();
    const timezone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(timezone).toBe('Asia/Tokyo');
    const user = generateUser();
    const client = '入力基準 合成利用者';
    await setupNewOrg(page, user);
    await registerStaff(page, user.name, user.email);
    await expect(page.locator('.MuiDrawer-modal')).toBeHidden();
    await registerClient(page, client);
    const sample = mode ? startSample(user.orgName) : null;
    await expect(page.locator('.MuiDrawer-modal')).toBeHidden();
    await clickMenu(page, '記録を作成');
    await expect(page.locator('.MuiDrawer-modal')).toBeHidden();

    // Default: five nonoverlapping visits yesterday. Opt in to replay
    // the 20 standard visits from the stage-one plan in each chosen mode.
    const today = new Date();
    const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    const date = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(yesterday);
    const listUrl = /\/app\/record$/;
    await expect(page).toHaveURL(listUrl);
    const clientCard = page.getByText(`${client} 様`, { exact: true });
    const saved = page.getByText('記録を送信しました', { exact: true });
    const samples = [];
    for (let visit = 0; visit < (sample?.plan.days.length ?? 5); visit += 1) {
      await expect(clientCard).toBeVisible();
      // Do not let a notification from an earlier sample count as this write.
      await expect(saved).toBeHidden();
      let activations = 0;
      let fills = 0;
      const activate = async (locator: Locator) => {
        await (isMobile ? locator.tap() : locator.click());
        activations += 1;
      };
      const fill = async (locator: Locator, value: string) => {
        await locator.fill(value);
        fills += 1;
      };

      const entryStart = performance.now();
      await activate(clientCard);
      await expect(page).toHaveURL(url => /^\/app\/record\/[^/]+$/.test(url.pathname));
      await expect(page.getByRole('group', { name: '記録操作' })).toBeVisible();
      // Date inputs are rendered by the actual form. Separate navigation from
      // scripted entry so a slow route cannot be mistaken for extra input time.
      await expect(page.getByLabel('開始日時', { exact: true })).toBeEditable();
      const formReady = performance.now();
      const clock = (hour: number) => `${date}T${String(hour).padStart(2, '0')}:00`;
      await fill(page.getByLabel('開始日時', { exact: true }), sample ? sample.plan.days[visit] + 'T' + sample.plan.input.start : clock(8 + visit));
      await fill(page.getByLabel('終了日時', { exact: true }), sample ? sample.plan.days[visit] + 'T' + sample.plan.input.end : clock(9 + visit));
      await fill(page.getByLabel('サービス提供'), '1');
      await fill(page.getByLabel('移動', { exact: true }), '0.5');
      await fill(page.getByLabel('精算額'), '0');
      const fieldsEntered = performance.now();
      await activate(page.getByRole('button', { name: '送信', exact: true }));
      const confirmSend = page.getByRole('button', { name: '送信する', exact: true });
      await expect(confirmSend).toBeVisible();
      const saveStart = performance.now();
      await activate(confirmSend);
      const frame = sample ? await saveEndFrame(page) : undefined;
      await expect(saved).toBeVisible();
      const saveEnd = frame ?? performance.now();
      await expect(page).toHaveURL(listUrl);
      expect({ activations, fills }).toEqual({ activations: 3, fills: 5 });
      sample?.verify(visit);
      samples.push({
        ...(sample && { verifiedWrite: true, confirmToReadbackMs: Math.round(performance.now() - saveStart), phase: visit === 0 ? 'cold' : 'warm' }),
        activations,
        scriptedFieldFills: fills,
        listToFormReadyMs: Math.round(formReady - entryStart),
        scriptedInputMs: Math.round(fieldsEntered - formReady),
        sendToConfirmationMs: Math.round(saveStart - fieldsEntered),
        listToConfirmationMs: Math.round(saveStart - entryStart),
        confirmToSuccessMs: Math.round(saveEnd - saveStart),
      });
    }

    // Nearest-rank p95. No CI threshold. This is synthetic timing only.
    const orderedSaves = samples.map(sample => sample.confirmToSuccessMs).sort((a, b) => a - b);
    const orderedReads = samples.map(row => row.confirmToReadbackMs ?? 0).sort((a, b) => a - b);
    const measurement = {
      schemaVersion: sample ? 3 : 2,
      ...(sample && { descriptiveReadbackP95Ms: orderedReads[Math.ceil(orderedReads.length * 0.95) - 1], mode, timer: 'raf', input: sample.plan.input, days: sample.plan.days }),
      scenario: 'synthetic standard visit, current implementation',
      project: testInfo.project.name,
      viewport: page.viewportSize(),
      timezone,
      activations: isMobile ? 'touch taps' : 'mouse clicks',
      n: samples.length,
      samples,
      descriptiveSaveP95Ms: orderedSaves[Math.ceil(orderedSaves.length * 0.95) - 1],
    };
    if (sample) writeFileSync(testInfo.outputPath('record-' + mode + '.json'), JSON.stringify(measurement));
    console.log(`[record-baseline] ${JSON.stringify(measurement)}`);
    await testInfo.attach('record-input-baseline', {
      body: JSON.stringify(measurement, null, 2),
      contentType: 'application/json',
    });
  });

  test('AI出典の補助取得が未完了でも通常の下書きを送信できる (#282)', async ({ page, isMobile }) => {
    test.slow();
    const user = generateUser();
    const client = '補助取得確認 合成利用者';
    await setupNewOrg(page, user);
    await registerStaff(page, user.name, user.email);
    await expect(page.locator('.MuiDrawer-modal')).toBeHidden();
    await registerClient(page, client);
    await expect(page.locator('.MuiDrawer-modal')).toBeHidden();
    await clickMenu(page, '記録を作成');
    await expect(page.locator('.MuiDrawer-modal')).toBeHidden();
    const activate = (locator: Locator) => isMobile ? locator.tap() : locator.click();
    await activate(page.getByText(`${client} 様`, { exact: true }));
    await expect(page).toHaveURL(url => /^\/app\/record\/[^/]+$/.test(url.pathname));
    await expect(page.getByRole('group', { name: '記録操作' })).toBeVisible();

    const date = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(Date.now() - 24 * 60 * 60 * 1000));
    await page.getByLabel('開始日時', { exact: true }).fill(`${date}T09:00`);
    await page.getByLabel('終了日時', { exact: true }).fill(`${date}T10:00`);
    await page.getByLabel('サービス提供').fill('1');
    await page.getByLabel('移動', { exact: true }).fill('0.5');
    await page.getByLabel('精算額').fill('0');

    // Hold only the actual optional AI provenance read; the draft write and
    // final submit still go through the runner's unmocked local backend.
    const provenanceEndpoint = (url: URL) => url.pathname === '/api/e2e-supabase/rest/v1/ai_import_provenance';
    const reads: string[] = [];
    let releaseRead!: () => void;
    const blockedRead = new Promise<void>(resolve => { releaseRead = resolve; });
    let resumedReads = 0;
    await page.route(provenanceEndpoint, async route => {
      if (route.request().method() !== 'GET') return route.continue();
      reads.push(new URL(route.request().url()).searchParams.get('report_id') ?? '');
      await blockedRead;
      resumedReads += 1;
      // The originating form may already have been torn down when we release.
      await route.abort('aborted').catch(() => undefined);
    });
    try {
      await activate(page.getByRole('button', { name: '下書き', exact: true }));
      await expect(page.getByText('下書きを保存しました', { exact: true })).toBeVisible();
      await expect(page).toHaveURL(url => Boolean(url.searchParams.get('reportId')));
      const reportId = new URL(page.url()).searchParams.get('reportId');
      await expect.poll(() => reads).toContain(`eq.${reportId}`);
      const send = page.getByRole('button', { name: '送信', exact: true });
      await expect(send).toBeEnabled();
      await activate(send);
      await activate(page.getByRole('button', { name: '送信する', exact: true }));
      await expect(page.getByText('記録を送信しました', { exact: true })).toBeVisible();
      await expect(page).toHaveURL(/\/app\/record$/);
      expect(resumedReads).toBe(0);
    } finally {
      releaseRead();
      await page.unrouteAll({ behavior: 'wait' });
    }
  });
});
