import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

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

const groups = new Set();
let interrupted;
let drainage;

function groupExists(group) {
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    // Failure to establish absence is not proof of a clean shutdown.
    return true;
  }
}

function forgetAbsentGroups() {
  for (const group of groups) {
    if (!groupExists(group)) groups.delete(group);
  }
}

function signalGroups(signal) {
  forgetAbsentGroups();
  for (const group of groups) {
    // Each recorded group was made by one of our own detached children.
    try { process.kill(-group, signal); } catch (error) {
      if (error.code === 'ESRCH') groups.delete(group);
      else console.error('Unable to signal one disposable CI prerequisite.');
    }
  }
}

async function groupsExitWithin(ms) {
  const deadline = performance.now() + ms;
  while (true) {
    forgetAbsentGroups();
    if (!groups.size) return true;
    if (performance.now() >= deadline) return false;
    await delay(50);
  }
}

async function stopGroups(signal) {
  signalGroups(signal);
  if (await groupsExitWithin(3_000)) return;
  signalGroups('SIGKILL');
  if (!await groupsExitWithin(1_500)) {
    // E.g. there may still be a zombie not yet reaped by the runner. Never
    // report success if we could not establish that the groups are absent.
    console.error('Unable to confirm that all disposable CI prerequisites stopped.');
  }
}

function interrupt(signal) {
  if (interrupted) return;
  interrupted = signal;
  drainage ??= stopGroups(signal);
}

function run(label, command, args) {
  return new Promise(resolve => {
    const started = performance.now();
    const startFailed = () => console.error(`Unable to start ${label}.`);
    const finish = status => {
      // The current group can outlive its direct leader. Forget it only
      // when no process in that group exists.
      forgetAbsentGroups();
      const outcome = Number.isInteger(status) && status >= 0 ? status : 1;
      console.log(`[empty-db-prep:${label}] ${((performance.now() - started) / 1_000).toFixed(1)}s ${outcome === 0 ? 'ok' : 'failed'}`);
      resolve(outcome);
    };
    let child;
    try {
      child = spawn(command, args, { detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
    } catch {
      // No close event follows a synchronous spawn failure. Treat it as a
      // failed result so Promise.all still joins the other group and drains
      // any descendants before the workflow's cleanup can start.
      startFailed();
      finish(1);
      return;
    }
    if (child.pid) groups.add(child.pid);
    child.on('error', startFailed);
    child.once('close', finish);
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
  forgetAbsentGroups();
  const unexpectedDescendants = !interrupted && groups.size > 0;
  if (unexpectedDescendants) {
    console.error('A disposable CI prerequisite left running subprocesses.');
    drainage ??= stopGroups('SIGTERM');
  }
  // In particular, don't retire the signal watchdog merely because the two
  // directly spawned leaders have exited.
  await drainage;
  process.off('SIGINT', onInterrupt);
  process.off('SIGTERM', onTerminate);
  process.exitCode = interrupted ? (interrupted === 'SIGINT' ? 130 : 143) : (db || dependencies || Number(unexpectedDescendants));
} catch {
  console.error('Database preparation requires the dedicated disposable CI project.');
  process.exitCode = 1;
}
