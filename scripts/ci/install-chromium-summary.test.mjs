import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';

const action = readFileSync(new URL('../../.github/actions/install-chromium/action.yml', import.meta.url), 'utf8');
const step = action.split('    - name: Install headless Chromium and operating system dependencies\n')[1];
const first = step.match(/^      shell: bash\n      run: ([^\n]+)\n/);
assert.ok(first, 'the Chromium installer is a standalone Bash step');
const installer = first[1] === '|'
  ? step.slice(first[0].length).match(/^(?: {8}[^\n]*\n)+/)[0].replace(/^ {8}/gm, '') : first[1];
const summaryTitle = '### Chromium setup failed before E2E';
const sentinel = 'SYNTHETIC_INSTALLER_OUTPUT_MUST_NOT_ENTER_SUMMARY';

function runInstall(t, exitCode, summaryMode = 'file') {
  const dir = mkdtempSync(join(tmpdir(), 'care-test-chromium-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const argsPath = join(dir, 'args');
  const summaryPath = join(dir, 'step summary.md');
  writeFileSync(join(dir, 'npx'), `#!/bin/bash
printf '%s\\n' "$@" >> "$FAKE_ARGS"
printf '%s\\n' '${sentinel}' >&2
exit "$FAKE_EXIT"
`, { mode: 0o700 });
  writeFileSync(summaryPath, 'Earlier summary\n');
  const env = {
    PATH: [dir, '/usr/bin', '/bin'].join(delimiter), FAKE_ARGS: argsPath, FAKE_EXIT: String(exitCode),
    ...(summaryMode !== 'missing' ? { GITHUB_STEP_SUMMARY: summaryMode === 'file' ? summaryPath : dir } : {}),
  };
  const call = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', installer], { env, encoding: 'utf8' });
  assert.equal(call.error, undefined);
  assert.equal(call.signal, null);
  assert.equal(call.status, exitCode);
  assert.equal(readFileSync(argsPath, 'utf8'), 'playwright\ninstall\n--with-deps\n--only-shell\nchromium\n');
  return { call, summary: readFileSync(summaryPath, 'utf8') };
}

test('Chromium installation success runs the same command once and emits no failure summary', t => {
  const { call, summary } = runInstall(t, 0);
  assert.equal(summary, 'Earlier summary\n');
  assert.doesNotMatch(call.stdout, /::error/);
});

test('Chromium installation failure emits only a fixed pre-E2E summary and keeps the failing code', t => {
  const { call, summary } = runInstall(t, 100);
  assert.match(call.stderr, new RegExp(sentinel));
  assert.match(call.stdout, /::error title=Chromium setup failed::/);
  assert.ok(summary.startsWith(`Earlier summary\n${summaryTitle}\n`));
  assert.doesNotMatch(summary, new RegExp(sentinel));
});

test('a missing or unusable summary file does not override installer failure', t => {
  for (const mode of ['missing', 'directory']) {
    const { call, summary } = runInstall(t, 17, mode);
    assert.equal(summary, 'Earlier summary\n');
    assert.match(call.stdout, /::error title=Chromium setup failed::/);
  }
});
