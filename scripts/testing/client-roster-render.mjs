// Local synthetic rendering only. No Next server, session, external requests, or DB.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const pageSource = 'src/app/app/clients/page.tsx';
const gitFile = (sha, path) => execFileSync('git', ['show', sha + ':' + path], { encoding: 'utf8' });
// Pass the reviewed DataTable branch when #739 is not yet in the checkout.
const tableFile = 'src/components/ui/DataTable.tsx';
const mobileTable = process.argv[2] ? gitFile(process.argv[2], tableFile) : readFileSync(tableFile, 'utf8');
const mocks = {
  'next/navigation': 'export const useRouter = () => ({})',
  '@/app/actions/clients': 'export const createClient = null, softDeleteClient = null, setClientArchived = null, updateClientName = null',
  '@/context/WorkspaceContext': "export const useWorkspace = () => ({currentOrg:{id:'synthetic'},userId:'synthetic',loading:false})",
  '@/components/ui/ToastProvider': 'export const useToast = () => ({})',
  '@/components/ui/ConfirmProvider': 'export const useConfirm = () => null',
  '@/lib/supabase': `export const supabase = {from(){
    let active = false;
    return {select(){return this},eq(){return this},is(column){if(column==='archived_at') active=true; return this},
      order(){return this},then(done){done({data:active ? window.rows.filter(r=>!r.archived_at) : window.rows})}}
  }}`,
};
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
    import {createRoot} from 'react-dom/client';
    import {ThemeProvider, CssBaseline} from '@mui/material';
    import theme from '@/theme';
    import Before from 'before';
    import After from 'after';
    window.mount = (el, candidate) => {
      const Page = candidate ? After : Before;
      const root = createRoot(el);
      root.render(<ThemeProvider theme={theme}><CssBaseline/><Page/></ThemeProvider>);
      return () => root.unmount();
    };
  ` },
  bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'synthetic', setup(b) {
    b.onResolve({ filter: /.*/ }, ({ path }) =>
      ['before', 'after'].includes(path) || Object.hasOwn(mocks, path) ? { path, namespace: 'synthetic' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'synthetic' }, ({ path }) => ({
      loader: 'tsx', resolveDir: process.cwd(), contents: mocks[path] ??
        (path === 'before' ? gitFile('9e893682', pageSource) : readFileSync(pageSource, 'utf8')),
    }));
    b.onLoad({ filter: /\/ui\/DataTable\.tsx$/ }, () => ({ loader: 'tsx', contents: mobileTable }));
  } }],
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, offline: true });
  page.on('pageerror', e => console.error(e.message));
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  for (const size of [50, 500]) {
    const observations = await page.evaluate(async count => {
      window.rows = Array.from({length: count}, (_,id) => ({
        id: String(id), name: '合成' + id, assignments: [], archived_at: id % 5 ? null : '2026-01-01',
      }));
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const results = [[], []];
      for (let i = -1; i < 30; i++) {
        for (const variant of (i % 2 ? [0,1] : [1,0])) {
          const host = document.body.appendChild(document.createElement('div'));
          const measure = async (start, expected, firstName) => {
            const begin = performance.now();
            start();
            while (host.querySelectorAll('[role=listitem]').length !== expected || !host.querySelector('[role=listitem]')?.textContent.includes(firstName)) {
              if (performance.now() - begin > 10000) throw new Error('Expected roster size ' + expected);
              await frame();
            }
            host.getBoundingClientRect();
            return performance.now() - begin;
          };
          let unmount;
          const initial = await measure(() => {unmount = window.mount(host, variant)}, variant ? 20 : count * 0.8, '合成1');
          const toggle = await measure(() => host.querySelector('input[type=checkbox]').click(), variant ? 20 : count, '合成0');
          if (i >= 0) results[variant].push([initial, toggle]);
          unmount();
          host.remove();
          await frame();
        }
      }
      return results;
    }, size);
    for (const [variant, samples] of observations.entries()) {
      const stats = i => {
        const series = samples.map(row => row[i]).sort((a,b) => a-b);
        return [series[14], series[28]].map(value => value.toFixed(1));
      };
      console.log({ size, variant, n:samples.length, initial:stats(0), toggle:stats(1) });
    }
  }
} finally {
  await browser.close();
}
