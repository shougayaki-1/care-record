import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Both commands formerly ran in the same required Actions job. Refuse a
// normal development checkout or an incorrectly prepared disposable project.
function isDisposableJob() {
  const { CI, GITHUB_ACTIONS, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } = process.env;
  if (CI !== 'true' || GITHUB_ACTIONS !== 'true'
    || !/^[1-9][0-9]*$/.test(GITHUB_RUN_ID ?? '') || !/^[1-9][0-9]*$/.test(GITHUB_RUN_ATTEMPT ?? '')
    || process.platform === 'win32') return false;
  const project = `care-record-owner-add-test-${GITHUB_RUN_ID}a${GITHUB_RUN_ATTEMPT}`;
  const ids = readFileSync('supabase/config.toml', 'utf8').split(/\r?\n/)
    .filter(line => /^[ \t]*project_id[ \t]*=/.test(line));
  return ids.length === 1 && ids[0] === `project_id = "${project}"`;
}

const children = new Set();
let interrupted;
let forceStop;

function signalChild(child, signal) {
  if (!child.pid) return;
  // Only signal groups we started with detached:true on this runner.
  try { process.kill(-child.pid, signal); } catch (error) {
    if (error.code !== 'ESRCH') console.error('Unable to signal one disposable CI prerequisite.');
  }
}

function interrupt(signal) {
  if (interrupted) return;
  interrupted = signal;
  for (const child of children) signalChild(child, signal);
  forceStop = setTimeout(() => {
    for (const child of children) signalChild(child, 'SIGKILL');
  }, 3_000).unref();
}

function run(label, command, args) {
  return new Promise(resolve => {
    const started = performance.now();
    const child = spawn(command, args, { detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
    children.add(child);
    child.on('error', () => console.error(`Unable to start ${label}.`));
    child.once('close', status => {
      children.delete(child);
      const outcome = Number.isInteger(status) && status >= 0 ? status : 1;
      console.log(`[empty-db-prep:${label}] ${((performance.now() - started) / 1_000).toFixed(1)}s ${outcome === 0 ? 'ok' : 'failed'}`);
      resolve(outcome);
    });
  });
}

try {
  if (!isDisposableJob()) throw new Error('not a disposable CI project');
  const onInterrupt = () => interrupt('SIGINT');
  const onTerminate = () => interrupt('SIGTERM');
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  // Let both prerequisites finish and join even on ordinary failure. This
  // prevents the always() cleanup step from racing a still-starting DB.
  const [db, dependencies] = await Promise.all([
    run('supabase-start', 'supabase', ['db', 'start']),
    run('http-dependency-install', 'npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund']),
  ]);
  clearTimeout(forceStop);
  process.off('SIGINT', onInterrupt);
  process.off('SIGTERM', onTerminate);
  process.exitCode = interrupted ? (interrupted === 'SIGINT' ? 130 : 143) : (db || dependencies);
} catch {
  console.error('Database preparation requires the dedicated disposable CI project.');
  process.exitCode = 1;
}
