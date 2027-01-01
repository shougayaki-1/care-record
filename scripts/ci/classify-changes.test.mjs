import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { classifyFiles } from './classify-changes.mjs';

test('documentation-only edits skip heavyweight checks but retain the PR secret scan', () => {
  assert.deepEqual(classifyFiles(['README.md', 'docs/testing.md'], 'pull_request'), {
    core: false,
    vercelConfig: false,
    database: false,
    databaseUpgrade: false,
    ui: false,
    transport: false,
    e2eCritical: false,
    e2eAll: false,
    e2eFiles: [],
    dependencies: false,
    secretScan: true,
  });
});

test('application changes run core checks and critical E2E', () => {
  const result = classifyFiles(['src/app/app/record/page.tsx'], 'pull_request');
  assert.equal(result.core, true);
  assert.equal(result.e2eCritical, true);
  assert.equal(result.database, false);
});

test('migration changes run database and critical E2E checks', () => {
  const result = classifyFiles(['supabase/migrations/20260923000000_example.sql'], 'pull_request');
  assert.equal(result.core, true);
  assert.equal(result.database, true);
  assert.equal(result.databaseUpgrade, true);
  assert.equal(result.e2eCritical, true);
});

test('ready payroll migrations require both browser matrices and dependency audit', () => {
  for (const path of [
    'supabase/migrations/20261222000230_attendance_v2_ordinary_payroll.sql',
    './supabase/migrations/20261222000231_attendance_v2_ordinary_payroll_setup.sql',
    'supabase/migrations/20261222000232_payroll.sql',
  ]) {
    for (const opts of [{ draft: false }, undefined]) {
      const result = classifyFiles([path], 'pull_request', opts);
      for (const check of ['core', 'database', 'databaseUpgrade', 'ui', 'transport', 'e2eAll', 'dependencies']) {
        assert.equal(result[check], true, `${path}: ${check}`);
      }
      assert.equal(result.e2eCritical, false);
    }
    for (const result of [classifyFiles([path], 'pull_request', { draft: true }), classifyFiles([path], 'push')]) {
      assert.equal(result.e2eAll, false);
      assert.equal(result.dependencies, false);
      assert.equal(result.databaseUpgrade, true);
      assert.equal(result.e2eCritical, true);
    }
  }
});

test('only standard payroll migration paths escalate a ready PR', () => {
  for (const path of ['docs/payroll.sql', 'supabase/tests/payroll.test.sql',
    'supabase/migrations/20261222000230_payroll_backup/readme.sql',
    'supabase/migrations/20261222000230_notpayroll.sql',
    'supabase/migrations/20261222000230_payroll.sql.bak']) {
    const result = classifyFiles([path], 'pull_request', { draft: false });
    assert.equal(result.e2eAll, false, path);
    assert.equal(result.dependencies, false, path);
  }
});

test('auth and data action changes also run database checks', () => {
  const result = classifyFiles(['src/app/actions/clients.ts'], 'pull_request');
  assert.equal(result.database, true);
  assert.equal(result.e2eCritical, true);
  assert.equal(classifyFiles(['src/proxy.ts'], 'pull_request').database, true);
});

test('permissions changes run database checks and E2E infrastructure runs the full suite', () => {
  assert.equal(classifyFiles(['src/utils/permissions.ts'], 'pull_request').database, true);
  assert.equal(classifyFiles(['scripts/e2e/run-local.mjs'], 'pull_request').e2eAll, true);
});

test('Storybook and component changes run UI checks', () => {
  const result = classifyFiles(['src/components/record/RecordMetaForm.tsx'], 'pull_request');
  assert.equal(result.ui, true);
  assert.equal(result.core, true);
});

test('dependency changes run audit, UI, production transport and full E2E', () => {
  const result = classifyFiles(['package-lock.json'], 'pull_request');
  assert.equal(result.dependencies, true);
  assert.equal(result.e2eAll, true);
  assert.equal(result.ui, true);
  assert.equal(result.transport, true);
});

test('E2E test edits run the wider suite without also running the smoke suite', () => {
  const result = classifyFiles(['tests/integration-flow.spec.ts'], 'pull_request');
  assert.equal(result.e2eAll, true);
  assert.equal(result.e2eCritical, false);
});

test('weekly schedule exercises core, DB, browser contracts and full E2E', () => {
  assert.deepEqual(classifyFiles([], 'schedule'), {
    core: true,
    vercelConfig: true,
    database: true,
    databaseUpgrade: false,
    ui: true,
    transport: true,
    e2eCritical: false,
    e2eAll: true,
    e2eFiles: [],
    dependencies: true,
    secretScan: false,
  });
});

test('shared UI inputs and story dependencies select browser tests', () => {
  for (const path of ['src/theme.ts', 'src/app/globals.css', 'src/hooks/useCalendarSync.ts',
    'src/context/WorkspaceContext.tsx', 'src/app/app/accounts/AccountList.tsx', 'src/utils/date.ts']) {
    assert.equal(classifyFiles([path], 'pull_request').ui, true, path);
  }
});

test('unit-only edits run core tests without provisioning databases or browsers', () => {
  const result = classifyFiles(['src/app/actions/shifts/list.test.ts', 'src/components/ui/Button.test.tsx'], 'pull_request');
  assert.equal(result.core, true);
  for (const key of ['database', 'databaseUpgrade', 'ui', 'transport', 'e2eCritical', 'e2eAll']) {
    assert.equal(result[key], false, key);
  }
});

test('CI infrastructure changes exercise the jobs they control', () => {
  for (const path of ['.github/workflows/ci.yml', '.github/workflows/ci-mobile-e2e.yml',
    '.github/actions/install-chromium/action.yml',
    'scripts/ci/classify-changes.mjs', 'playwright.config.ts']) {
    const result = classifyFiles([path], 'pull_request');
    for (const key of ['core', 'database', 'databaseUpgrade', 'ui', 'transport', 'e2eAll']) assert.equal(result[key], true, `${path}: ${key}`);
  }
});

test('feature implementation edits retain smoke and add the related regressions', () => {
  for (const [path, expected] of [
    ['src/app/actions/authSecurity.ts', 'tests/password-recovery.spec.ts'],
    ['src/app/app/reports/ReportsClientPage.tsx', 'tests/report-filters.spec.ts'],
    ['src/hooks/useRecordForm.ts', 'tests/record-routing.spec.ts'],
    ['src/app/actions/reports.ts', 'tests/integration-flow.spec.ts'],
    ['src/app/app/accounts/AccountList.tsx', 'tests/admin-features.spec.ts'],
  ]) {
    const result = classifyFiles([path], 'pull_request');
    assert.equal(result.e2eCritical, true, path);
    assert.ok(result.e2eFiles.includes(expected), path);
    assert.ok(result.e2eFiles.includes('tests/tenant-isolation.spec.ts'), path);
    assert.equal(new Set(result.e2eFiles).size, result.e2eFiles.length);
  }
});

test('production transport is selected by its helper, fixture and Next configuration', () => {
  for (const path of ['src/utils/errors.ts', 'src/utils/actionResultServer.ts', 'src/types/actionResult.ts',
    'scripts/testing/action-result-transport.mjs', 'next.config.ts']) {
    assert.equal(classifyFiles([path], 'pull_request').transport, true, path);
  }
});

test('manual runs exercise all suites', () => {
  const result = classifyFiles([], 'workflow_dispatch');
  assert.equal(result.core, true);
  assert.equal(result.database, true);
  assert.equal(result.databaseUpgrade, true);
  assert.equal(result.ui, true);
  assert.equal(result.e2eAll, true);
  assert.equal(result.dependencies, true);
});


test('root vercel.json-only changes select the offline contract and keep heavyweight jobs skipped', () => {
  for (const event of ['pull_request', 'push']) {
    const result = classifyFiles(['./vercel.json'], event);
    assert.equal(result.vercelConfig, true);
    assert.equal(result.secretScan, event === 'pull_request');
    for (const key of ['core', 'database', 'databaseUpgrade', 'ui', 'transport', 'e2eCritical', 'e2eAll', 'dependencies']) {
      assert.equal(result[key], false, key);
    }
  }
});

test('the Vercel check is selected by its own test but not by lookalike, docs or unrelated unit paths', () => {
  assert.equal(classifyFiles(['scripts/ci/vercel-config.test.mjs'], 'pull_request').vercelConfig, true);
  for (const path of ['docs/vercel.md', 'examples/vercel.json', 'vercel.json.bak', 'src/utils/date.test.ts']) {
    assert.equal(classifyFiles([path], 'pull_request').vercelConfig, false, path);
  }
  assert.equal(classifyFiles(['.github/workflows/ci.yml'], 'pull_request').vercelConfig, true);
  assert.equal(classifyFiles([], 'workflow_dispatch').vercelConfig, true);
});


test('the CI event CLI still selects the Vercel contract if the root config was renamed', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'care-vercel-ci-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'CI fixture');
  writeFileSync(join(cwd, 'vercel.json'), '{}');
  git('add', 'vercel.json');
  git('commit', '-qm', 'Add root Vercel config');
  const base = git('rev-parse', 'HEAD').trim();
  git('mv', 'vercel.json', 'retired.json');
  git('commit', '-qm', 'Rename root Vercel config');

  const eventPath = join(cwd, 'event.json');
  const outputPath = join(cwd, 'output.txt');
  writeFileSync(eventPath, JSON.stringify({ pull_request: { base: { sha: base } } }));
  const entry = realpathSync(fileURLToPath(new URL('./classify-changes.mjs', import.meta.url)));
  execFileSync(process.execPath, [entry], { cwd, env: {
    ...env, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath,
  } });
  const output = readFileSync(outputPath, 'utf8');
  assert.match(output, /^vercelConfig=true$/m);
  assert.match(output, /^core=false$/m);
});

test('the Ready event selects the same mandatory checks after the merge candidate changes', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'care-pr-ready-ci-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'CI fixture');
  git('commit', '--allow-empty', '-qm', 'Base');
  const base = git('rev-parse', 'HEAD');
  const migration = 'supabase/migrations/20261221000000_fixture.sql';
  mkdirSync(join(cwd, 'supabase/migrations'), { recursive: true });
  writeFileSync(join(cwd, migration), '-- Path-only CI fixture; never executed.\n');
  git('add', migration);
  git('commit', '-qm', 'Synthetic migration change');
  const head = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  const draftMerge = git('commit-tree', tree, '-p', base, '-p', head, '-m', 'Draft candidate');
  const readyMerge = git('commit-tree', tree, '-p', base, '-p', head, '-m', 'Ready candidate');
  assert.notEqual(draftMerge, readyMerge);

  const eventPath = join(cwd, 'event.json');
  const entry = realpathSync(fileURLToPath(new URL('./classify-changes.mjs', import.meta.url)));
  function scope(action, draft, merge, headSha = head) {
    const outputPath = join(cwd, action + '.txt');
    git('checkout', '-q', '--detach', merge);
    writeFileSync(eventPath, JSON.stringify({
      action,
      pull_request: { draft, base: { sha: base }, head: { sha: headSha }, merge_commit_sha: merge },
    }));
    execFileSync(process.execPath, [entry], { cwd, env: {
      ...env, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath,
      GITHUB_REF: 'refs/pull/1/merge', GITHUB_SHA: merge,
    } });
    return readFileSync(outputPath, 'utf8');
  }

  const ready = scope('ready_for_review', false, readyMerge);
  assert.equal(ready, scope('opened', true, draftMerge));
  for (const selected of ['core', 'database', 'databaseUpgrade', 'e2eCritical', 'secretScan']) {
    assert.match(ready, new RegExp('^' + selected + '=true$', 'm'), selected);
  }

  git('checkout', '-q', '--detach', head);
  const payroll = 'supabase/migrations/20261221000001_ordinary_payroll.sql';
  writeFileSync(join(cwd, payroll), '-- Path-only payroll migration fixture.\n');
  git('add', payroll);
  git('commit', '-qm', 'Synthetic payroll migration change');
  const payrollHead = git('rev-parse', 'HEAD');
  const payrollTree = git('rev-parse', 'HEAD^{tree}');
  const payrollMerge = git('commit-tree', payrollTree, '-p', base, '-p', payrollHead, '-m', 'Payroll candidate');
  const payrollDraft = scope('synchronize', true, payrollMerge, payrollHead);
  const payrollReady = scope('ready_for_review', false, payrollMerge, payrollHead);
  assert.match(payrollDraft, /^e2eAll=false$/m);
  assert.match(payrollDraft, /^dependencies=false$/m);
  assert.match(payrollReady, /^e2eAll=true$/m);
  assert.match(payrollReady, /^dependencies=true$/m);
  assert.match(payrollReady, /^databaseUpgrade=true$/m);
});

test('attendance transition fixtures on their own run the database upgrade and reset in the database job', () => {
  for (const path of [
    'scripts/testing/attendance-stopped-close-311.psql',
    'scripts/testing/attendance-leave-history-311.psql',
    'scripts/testing/attendance-multi-office-history-311.psql',
    'scripts/testing/attendance-v2-request.psql',
    'scripts/testing/attendance-v2-multi-office.psql',
    'scripts/testing/leave-settings-299.psql',
    'supabase/transition-tests/previous/attendance_v2_payroll_statements.test.sql',
    'supabase/transition-tests/pre-retirement/attendance_v2_operational_resume.test.sql',
    'supabase/transition-tests/post-retirement/attendance_signed_history.test.sql',
    'supabase/transition-tests/post-retirement/attendance_internal_readers.test.sql',
  ]) {
    assert.equal(classifyFiles([path], 'pull_request').database, true, path);
  }
});
