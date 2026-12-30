import { test, expect, type Locator } from '@playwright/test';
import assert from 'node:assert/strict';
import { closeSync, openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, hash, makeLedger, type Mode, type Scenario } from './ledger';
import { approve, beneficiary, participants } from './participants';
import { counters } from './counters';
import { delayedComparison } from './isolated';
import { getRecordDateErrors, isServiceTimeEntered, isValidTravelExpenseAmount } from '../../src/hooks/recordForm/recordFieldValidation';

const scenario = process.env.MATRIX_SCENARIO as Scenario;
const mode = process.env.MATRIX_MODE as Mode;
assert(['standard', 'direct', 'allowance_shortfall'].includes(scenario));
assert(['off', 'comparison', 'stopped'].includes(mode));
assert.equal(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED, String(mode !== 'off'));
const plan = fixture(scenario, process.env.MATRIX_MONTH ?? '');
const draft = process.env.MATRIX_DRAFT_QUEUE === 'true';
if (draft) assert(scenario === 'standard' && mode !== 'stopped');

// F1/F2 are valid start/end, F3 is the preselected worker, F4 service and
// F5 the valid amount for that one worker. Travel hours are entered voluntarily.
// Check these against the form validators, actual staff, stored values, and
// the template selected by the fixture. A changed template fails setup.
function requirements() {
  assert.deepEqual(Object.keys(getRecordDateErrors('', '')).sort(), ['endDateTime', 'startDateTime']);
  assert(!isServiceTimeEntered('') && !isValidTravelExpenseAmount(null));
  return ['F1', 'F2', 'F3', 'F4', 'F5'];
}

test('stage one | ' + scenario + ' | ' + mode, async ({ page, isMobile, browser }, info) => {
  const device = isMobile ? 'mobile_emulation' : 'desktop';
  const directory = process.env.MATRIX_OUTPUT!;
  const output = join(directory, [scenario, device, mode].join('-') + '.json');
  // Never overwrite an earlier attempt. A failed measurement stays in the packet.
  closeSync(openSync(output, 'wx', 0o600));
  const environment = {
    device, project: info.project.name, browser: browser.version(), viewport: page.viewportSize(),
    timezone: await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
  };
  assert.equal(environment.timezone, 'Asia/Tokyo');
  const samples: Record<string, unknown>[] = [];
  const cell = { scenario, device, mode, fixtureHash: hash({ plan, draft }), environmentHash: hash(environment),
    fixtureVerified: false, modeVerified: false, samples };
  const persist = () => writeFileSync(output, JSON.stringify(cell) + '\n');
  persist();
  const owner = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', timezoneId: 'Asia/Tokyo',
    viewport: { width: 1440, height: 980 } });
  let stage = 'setup';
  try {
    const admin = await owner.newPage();
    const { db, workerLabel } = await participants(admin, page, mode, draft);
    stage = 'evidence';
    const ledger = makeLedger(plan, db.scope);
    const meter = counters(page, mode);
    const before = db.inspect();
    const queue = draft && mode === 'comparison' ? delayedComparison(db.scope, plan.days[0], plan.days.at(-1)!) : null;
    const draftMs: number[] = [];
    const pending: string[] = [];
    const card = page.getByText(beneficiary + ' 様', { exact: true });
    const saved = page.getByText('記録を送信しました', { exact: true });
    // A 50 ms comparison needs a finer clock than the backoff of expect().
    // Keep the exact-text assertion as a separate check outside this interval.
    async function successFrame(message: string, start: number) {
      const visible = await page.waitForFunction(text => Array.from(document.querySelectorAll('[role="alert"]')).some(node => {
        if (node.textContent?.trim() !== text) return false;
        const box = node.getBoundingClientRect();
        const css = getComputedStyle(node);
        return box.width > 0 && box.height > 0 && css.visibility === 'visible' && Number(css.opacity) > 0;
      }), message, { polling: 'raf', timeout: 15_000 });
      const elapsed = Math.round(performance.now() - start);
      await visible.dispose();
      return elapsed;
    }
    for (const [index, day] of plan.days.entries()) {
      stage = 'start';
      await expect(page).toHaveURL(/\/app\/record$/);
      await expect(card).toBeVisible();
      await expect(saved).toBeHidden();
      const gate = db.inspect();
      queue?.pending();
      const initial = meter.read();
      let activations = 0, fills = 0, confirmations = 0;
      const activate = async (target: Locator) => {
        await (isMobile ? target.tap() : target.click());
        activations++;
      };
      const fill = async (target: Locator, value: string) => {
        await target.fill(value);
        fills++;
      };
      const row: Record<string, unknown> = {
        phase: index === 0 ? 'cold' : 'warm', retry: false, result: 'unknown', requiredFields: null,
        activations: null, confirmations: null, scriptedFieldFills: null, scriptedInputMs: null,
        confirmToSuccessMs: null, verifiedWrite: false, v2Actions: null, v2Rpcs: null, v2Receipts: null,
      };
      samples.push(row);
      persist();
      stage = 'form';
      await activate(card);
      await expect(page).toHaveURL(url => /^\/app\/record\/[^/]+$/.test(url.pathname));
      await expect(page.getByRole('group', { name: '記録操作' })).toBeVisible();
      await expect(page.getByText(workerLabel).first()).toBeVisible();
      await expect(page.getByLabel('開始日時', { exact: true })).toBeEditable();
      row.requiredFields = requirements();
      const started = performance.now();
      await fill(page.getByLabel('開始日時', { exact: true }), day + 'T' + plan.input.start);
      await fill(page.getByLabel('終了日時', { exact: true }), day + 'T' + plan.input.end);
      await fill(page.getByLabel('サービス提供'), plan.input.service);
      await fill(page.getByLabel('移動', { exact: true }), plan.input.travel);
      await fill(page.getByLabel('精算額'), plan.input.amount);
      row.scriptedInputMs = Math.round(performance.now() - started);
      row.scriptedFieldFills = fills;
      if (draft) {
        stage = 'draft';
        const startDraft = performance.now();
        await activate(page.getByRole('button', { name: '下書き', exact: true }));
        draftMs.push(await successFrame('下書きを保存しました', startDraft));
        await expect(page.getByText('下書きを保存しました', { exact: true })).toBeVisible();
        await expect(page).toHaveURL(url => !!url.searchParams.get('reportId'));
        await expect(page.getByRole('button', { name: '送信', exact: true })).toBeEnabled();
        await expect(page.getByText('下書きを保存しました', { exact: true })).toBeHidden();
      }
      stage = 'confirm';
      await activate(page.getByRole('button', { name: '送信', exact: true }));
      const confirm = page.getByRole('button', { name: '送信する', exact: true });
      await expect(confirm).toBeVisible();
      confirmations++;
      stage = 'submit';
      const start = performance.now();
      await activate(confirm);
      const elapsed = await successFrame('記録を送信しました', start);
      await expect(saved).toBeVisible();
      row.activations = activations;
      row.confirmations = confirmations;
      await expect(page).toHaveURL(/\/app\/record$/);
      stage = 'readback';
      const act = meter.read();
      const end = db.inspect();
      const read = db.saved(false, draft);
      assert.equal(read.length, index + 1);
      ledger.verify(read[index], index, false);
      pending.push(read[index].revision);
      assert.equal(new Set(pending).size, pending.length);
      assert.equal(act.counted - initial.counted, draft ? 2 : 1);
      assert(act.saves > initial.saves);
      assert(end.generation === before.generation && end.grant === before.grant);
      Object.assign(row, {
        result: 'ok', verifiedWrite: true, confirmToSuccessMs: elapsed,
        v2Rpcs: act.rpcs - initial.rpcs, v2Actions: act.actions - initial.actions,
        v2Receipts: end.receipts - gate.receipts,
      });
      persist();
    }
    meter.close();
    const recovery = queue?.recover();
    cell.modeVerified = true;
    stage = 'independent-review';
    await approve(admin, pending.length);
    stage = 'approved-readback';
    const approved = db.saved(true, draft);
    assert.equal(approved.length, plan.days.length);
    assert.deepEqual(approved.map(r => r.revision), pending);
    approved.forEach((row, index) => ledger.verify(row, index, true));
    const after = db.inspect();
    assert(before.generation === after.generation && before.grant === after.grant);
    assert.equal(after.receipts - before.receipts, samples.reduce((total, s) => total + Number(s.v2Receipts), 0));
    cell.fixtureVerified = true;
    writeFileSync(output + '.proof', JSON.stringify({
      environment, plan, draftMs, recovery, generation: before.generation, grant: before.grant,
      ledgerHash: ledger.frozen, versionsHash: hash(approved), approved: approved.length,
    }) + '\n', { flag: 'wx', mode: 0o600 });
    persist();
  } catch (error) {
    const item = samples.at(-1);
    if (item?.result === 'unknown' && error instanceof Error && error.name === 'TimeoutError') item.result = 'timeout';
    persist();
    // Only the stage, sample number and source locations go to test output.
    const trace = error instanceof Error ? error.stack?.split('\n').filter(s => /^\s+at .*stage-one\/.+\.ts:\d+/.test(s)) : [];
    throw new Error([stage, samples.length, ...trace ?? []].join(' '));
  } finally {
    await owner.close();
  }
});
