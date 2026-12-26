import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { inventoryWorkspaceStorage, dependencyIdentity } from './lib/workspace-storage.mjs';

const exec = promisify(execFile);
// Never let inherited repository/index/object/config variables redirect this
// read-only inventory or make a different index look clean. Keep no external
// Git configuration override (including GIT_CONFIG_KEY_*/VALUE_*).
function safeGitEnvironment() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  return { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
}
async function git(root, args) {
  const { stdout } = await exec('git', args, { cwd: root, encoding: 'utf8',
    env: safeGitEnvironment(), maxBuffer: 8 * 1024 * 1024 });
  return stdout;
}
const names = ['node_modules', '.next', 'coverage', 'test-results', 'playwright-report', 'blob-report', 'storybook-static'];
async function inspectGit(root) {
  const dirty = Boolean(await git(root, ['-c', 'core.fsmonitor=false', 'status', '--porcelain', '--untracked-files=normal']));
  const ignored = [];
  const tracked = [];
  for (const name of names) {
    if (await git(root, ['ls-files', '-z', '--', name])) tracked.push(name);
    try { await git(root, ['check-ignore', '-q', '--no-index', '--', name]); ignored.push(name); }
    catch (error) { if (error.code !== 1) throw error; }
  }
  return { dirty, tracked, ignored };
}

// Explicit invocation only. No network, install, link, copy, remove, cron, or
// worker state update. Limit scope to registered Git worktrees chosen by caller.
async function main() {
  const requested = process.argv.slice(2).map(path => resolve(path));
  if (!requested.length || requested.length > 16 || process.argv.slice(2).some(path => path.startsWith('-')))
    throw new Error('Usage: node scripts/codex/workspace-storage-inventory.mjs <registered-worktree> [...] (max 16)');
  const registered = (await git(process.cwd(), ['worktree', 'list', '--porcelain', '-z']))
    .split('\0').filter(line => line.startsWith('worktree ')).map(line => line.slice(9));
  if (!requested.every(path => registered.includes(path))) throw new Error('Unregistered worktree');
  const rows = await inventoryWorkspaceStorage({ worktrees: requested, inspectGit });
  const dependencies = await Promise.all(requested.map(async root => ({ root, identity: await dependencyIdentity(root) })));
  console.log(JSON.stringify({ reviewOnly: true, scope: 'selected-worktrees-only', rows, dependencies }, null, 2));
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Inventory failed'); process.exitCode = 1; });
