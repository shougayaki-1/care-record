// Standalone component experiment. Run with cwd at a checkout containing #747.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

assert(existsSync('src/components/settings/useMcpControlRead.ts'), 'Apply #747 first');
const features = ['Import', 'RecordRead', 'PersonSearch', 'ShiftRead', 'ShiftCreate', 'Kpi',
  'ShiftCancel', 'ShiftUpdate', 'RecordEdit', 'MasterEdit', 'ReportTransition'];
const entry = `
import { createRoot } from 'react-dom/client';
import { useState, useLayoutEffect, useRef } from 'react';
import { ThemeProvider, CssBaseline } from '@mui/material';
import theme from '@/theme';
import { checkManagementPermission, FULL_PERMISSIONS, EMPTY_PERMISSIONS } from '@/utils/permissions';
import { ConfirmProvider } from '@/components/ui/ConfirmProvider';
import { ToastProvider } from '@/components/ui/ToastProvider';
${features.map(key => "import { Mcp"+key+"Settings } from '@/components/settings/Mcp"+key+"Settings';").join('\n')}
const panels = [${features.map(key => 'Mcp'+key+'Settings')}];
const labels = ['記録送信','記録参照','利用者・スタッフ検索','シフト参照','シフト作成','集計参照','シフト取消','シフト変更','記録変更','マスタ変更','記録承認・差戻し'];
function List({ org }) {
  const [active, select] = useState(null);
  const [states, update] = useState({});
  const root = useRef(null);
  useLayoutEffect(() => {
    window.statusChanged = (id, state) => update(old => ({ ...old, [id]: state }));
  }, []);
  useLayoutEffect(() => {
    if (active !== null) root.current.querySelector('[data-panel="'+active+'"] textarea, [data-panel="'+active+'"] button')?.focus();
  }, [active]);
  return <div ref={root}>
    {window.trial && <nav>{labels.map((label,i) => <button key={i} aria-expanded={active === i}
      onClick={() => select(active === i ? null : i)}>{label}（{states[i] ?? '未取得'}）</button>)}</nav>}
    {panels.map((Panel,i) => <section key={i} data-panel={i} hidden={window.trial && active !== i}>
      <Panel organizationId={org} />
    </section>)}
  </div>;
}
const root = createRoot(document.getElementById('root'));
window.openOrg = org => root.render(<ThemeProvider theme={theme}><CssBaseline /><ToastProvider><ConfirmProvider>
  {checkManagementPermission(org === 'unavailable' ? EMPTY_PERMISSIONS : FULL_PERMISSIONS, 'integrations')
    ? <List key={org} org={org} /> : <div role="status">設定対象なし</div>}
</ConfirmProvider></ToastProvider></ThemeProvider>);
window.reads = Array(11).fill(0);
window.writes = 0;
window.read = async (i, org) => {
  const n = ++window.reads[i];
  const notify = window.statusChanged;
  if (org === 'delayed' && i === 5) {
    await new Promise(resolve => { window.finishOld = resolve; });
    notify(i, '有効');
    return { ok: true, data: { enabled: true, conditions: null, confirmed_at: null } };
  }
  if (org === 'failure' && i === 5 && n === 1) {
    notify(i, '取得失敗');
    throw new Error('synthetic');
  }
  const enabled = i === 10;
  notify(i, enabled ? '有効' : '停止中');
  return { ok: true, data: { enabled, conditions: null, confirmed_at: null } };
};
window.openOrg(window.fixture);
`;

const bundle = await build({
  stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() },
  alias: { '@': resolve('src') }, jsx: 'automatic', bundle: true, write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'fixture-only',
    setup(api) {
      api.onResolve({ filter: /^@\/app\/actions\// }, ({ path }) => ({ path, namespace: 'fixture' }));
      api.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => {
        const key = path.match(/\/mcp(\w*)Control$/)?.[1] || 'Import';
        const index = features.indexOf(key);
        assert(index >= 0);
        return { contents: `export const getMcp${key}Control = org => window.read(${index},org);
          export const setMcp${key}Control = () => { window.writes++; throw new Error("unexpected write") };` };
      });
      // Import only the two UI exports used by the panels.
      api.onResolve({ filter: /^@\/components\/ui$/ }, () => ({ path: 'ui', namespace: 'ui' }));
      api.onLoad({ filter: /.*/, namespace: 'ui' }, () => ({
        resolveDir: process.cwd(),
        contents: "export { AppButton } from '@/components/ui/AppButton'; export { AppTextField } from '@/components/ui/Fields';",
      }));
    },
  }],
});
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [360, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, offline: true });
    await page.route('**/*', route => route.abort());
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    async function load(trial, fixture = 'ready') {
      await page.goto('about:blank');
      await page.setContent('<html lang="ja"><body><div id="root"></div></body></html>');
      await page.evaluate(values => { Object.assign(window, values); }, { trial, fixture });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      if (fixture === 'unavailable') await page.getByText('設定対象なし').waitFor();
      else if (fixture === 'delayed') await page.waitForFunction(() => Boolean(window.finishOld));
      else await page.waitForFunction(() => window.reads.every(n => n === 1) && !document.querySelector('[role=progressbar]'));
    }
    const nav = page.locator('nav button');
    const panel = i => page.locator('[data-panel="' + i + '"]');
    const field = i => panel(i).getByLabel('AI提供先の確認結果・根拠');
    for (const trial of [false, true]) {
      await load(trial);
      assert.equal(await page.evaluate(() => innerWidth), width);
      for (const i of [0, 5, 10]) {
        const destination = trial ? nav.nth(i) : field(i);
        let tabs = 0;
        while (!await destination.evaluate(e => e === document.activeElement)) {
          assert(++tabs <= 80);
          await page.keyboard.press('Tab');
        }
        if (trial) await page.keyboard.press('Enter');
        assert(await field(i).evaluate(e => e === document.activeElement));
        assert.equal(await panel(i).getByRole('textbox').count(), 6);
        console.log({ width, trial, i, tabs, enter: Number(trial) });
        // Reset focus to the start without issuing new reads.
        await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus(); });
      }
      assert.deepEqual(await page.evaluate(() => window.reads), Array(11).fill(1));
      assert.equal(await page.evaluate(() => window.writes), 0);
    }
    await load(true, 'failure');
    await nav.first().click();
    await field(0).fill('編集中');
    assert.match(await nav.nth(5).innerText(), /取得失敗/);
    await nav.nth(5).click();
    await panel(5).getByRole('button', { name: /再試行/ }).click();
    await field(5).waitFor();
    await nav.first().click();
    assert.equal(await field(0).inputValue(), '編集中');
    assert.deepEqual(await page.evaluate(() => window.reads), features.map((_, i) => i === 5 ? 2 : 1));
    await page.evaluate(() => window.openOrg('second'));
    await page.waitForFunction(() => window.reads.every(n => n >= 2) && !document.querySelector('[role=progressbar]'));
    await nav.first().click();
    assert.equal(await field(0).inputValue(), '');
    assert.equal(await page.evaluate(() => window.writes), 0);
    // Keep the actual six inputs and confirmation. Never confirm a write.
    await nav.nth(5).click();
    const enable = panel(5).getByRole('button', { name: '確認して有効化' });
    await enable.click();
    const warning = page.getByRole('alert').filter({ hasText: 'すべての確認項目を入力してください' });
    await warning.getByRole('button').click();
    await warning.waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('dialog').count(), 0);
    const inputs = panel(5).getByRole('textbox');
    assert.equal(await inputs.count(), 6);
    for (const input of await inputs.all()) await input.fill('確認用');
    await enable.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '確認して有効にする' }).waitFor();
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.writes), 0);

    await load(true, 'delayed');
    assert.match(await nav.nth(5).innerText(), /未取得/);
    assert.match(await nav.last().innerText(), /有効/);
    await page.evaluate(() => window.openOrg('second'));
    await page.waitForFunction(() => window.reads.every(n => n === 2) && !document.querySelector('[role=progressbar]'));
    await page.evaluate(() => window.finishOld());
    await nav.nth(5).click();
    await field(5).waitFor();
    assert.match(await nav.nth(5).innerText(), /停止中/);
    assert.match(await panel(5).innerText(), /事業所の設定: 停止中/);
    assert.equal(await page.evaluate(() => window.writes), 0);

    await load(true, 'unavailable');
    assert.equal(await nav.count(), 0);
    assert.equal(await page.locator('[data-panel]').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.reads), Array(11).fill(0));
    assert.equal(await page.evaluate(() => window.writes), 0);
    assert.deepEqual(errors, []);
    console.log({ width, retry: 'isolated', confirmation: 'cancelled', lateRead: 'discarded', unavailable: 'no reads' });
    await page.close();
  }
} finally {
  await browser.close();
}
