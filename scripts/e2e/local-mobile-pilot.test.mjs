import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { compareE2EShardReports } from '../testing/e2e-shard-evidence.mjs';

const runner = fileURLToPath(new URL('./run-local.mjs', import.meta.url));

function mockCommands(t) {
  const root = mkdtempSync(join(tmpdir(), 'care-record-mobile-pilot-mocks-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const control = join(root, 'control.json');
  const log = join(root, 'invocations.jsonl');
  const preload = join(root, 'stub-ports.mjs');
  // Exercise the real runner and disposable config without opening even a
  // temporary socket. Each subprocess has a separate synthetic port range.
  writeFileSync(preload, [
    "import { EventEmitter } from 'node:events';",
    "import { syncBuiltinESMExports } from 'node:module';",
    "import net from 'node:net';",
    'let port = Number(process.env.FIXTURE_PORT_START);',
    'net.createServer = () => new class extends EventEmitter {',
    '  listen(number, host, ready) {',
    '    if (number !== 0 || host !== "127.0.0.1") throw new Error("not a loopback port probe");',
    '    this.port = port++;',
    '    queueMicrotask(ready);',
    '  }',
    '  address() { return { port: this.port }; }',
    '  close(done) { queueMicrotask(done); }',
    '};',
    'syncBuiltinESMExports();',
  ].join('\n'));
  let nextPortRange = 42000;
  writeFileSync(control, '{ "socket": "unix:///tmp/synthetic-docker.sock" }');
  const shim = [
    '#!' + process.execPath,
    'const fs = require("node:fs");',
    'const tool = require("node:path").basename(process.argv[1]);',
    'const args = process.argv.slice(2);',
    'const control = JSON.parse(fs.readFileSync(' + JSON.stringify(control) + '));',
    'const log = (data) => fs.appendFileSync(' + JSON.stringify(log) + ', JSON.stringify({ tool, ...data }) + "\\n");',
    'if (tool === "docker") {',
    '  log({ args });',
    '  console.log(args.at(-1) === "show" ? "default" : control.socket);',
    '} else if (tool === "supabase") {',
    '  const dir = args.at(-1);',
    '  const fixture = fs.readFileSync(dir + "/supabase/config.toml", "utf8");',
    '  if (control.expectPilot !== false && process.env.DOCKER_HOST !== control.socket) process.exit(22);',
    '  const ports = [...fixture.matchAll(/^\\s*(?:port|shadow_port|inspector_port)\\s*=\\s*(\\d+)/gm)].map(p => p[1]);',
    '  log({ args, project: fixture.match(/^project_id = "([^"]+)"/m)?.[1], ports });',
    '  if (args[0] === "status") console.log("API_URL=http://127.0.0.1:" + ports[0] + "\\nANON_KEY=synthetic-anonymous\\n"',
    '    + "SERVICE_ROLE_KEY=synthetic-service\\nDB_URL=postgresql://127.0.0.1:" + ports[1] + "/test");',
    '} else if (tool === "npm") {',
    '  log({ args, synthetic: process.env.APP_ENV === "test" && process.env.AI_IMPORT_ENABLED === "false"',
    '    && process.env.EXTERNAL_INTEGRATIONS_ENABLED === "false", forwarded: Boolean(process.env.PROBE_DONT_FORWARD) });',
    '} else if (tool === "npx") {',
    '  const output = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;',
    '  log({ args, output, forwarded: Boolean(process.env.PROBE_DONT_FORWARD) });',
    '  if (!output) process.exit(0);',
    '  const shard = args.find(arg => arg.startsWith("--shard="))?.slice(8).split("/").map(Number);',
    '  const cases = !shard ? ["fixture-a", "fixture-b", "fixture-skip"]',
    '    : shard[0] === 1 ? ["fixture-a", "fixture-skip"] : ["fixture-b"];',
    '  const stats = { duration: 200, expected: 0, skipped: 0, unexpected: 0, flaky: 0 };',
    '  const specs = cases.map(id => {',
    '    const expectedStatus = id === "fixture-skip" ? "skipped" : "passed";',
    '    const status = expectedStatus === "skipped" ? "skipped" : "expected";',
    '    stats[status]++;',
    '    return { id, tests: [{ projectName: "mobile-chrome", expectedStatus, status, results: [{ status: expectedStatus }] }] };',
    '  });',
    '  fs.writeFileSync(output, JSON.stringify({ config: { version: "1.61.1", workers: 1,',
    '    projects: [{ name: "mobile-chrome", repeatEach: 1, retries: 1 }],',
    '    shard: shard && { current: shard[0], total: shard[1] } || null }, errors: [], stats, suites: [{ specs }] }));',
    '} else process.exit(39);',
    '',
  ].join('\n');
  for (const command of ['docker', 'supabase', 'npm', 'npx']) {
    writeFileSync(join(bin, command), shim, { mode: 0o700 });
  }
  return {
    root,
    setControl: value => writeFileSync(control, JSON.stringify(value)),
    trace: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    run: (args, extraEnv = {}) => {
      nextPortRange += 20;
      return spawnSync(process.execPath, ['--import', preload, runner, ...args], {
        env: {
          PATH: bin, HOME: root, TMPDIR: root, PROBE_DONT_FORWARD: 'synthetic-value',
          FIXTURE_PORT_START: String(nextPortRange), ...extraEnv,
        },
        encoding: 'utf8', timeout: 15_000,
      });
    },
  };
}

const skip = process.platform === 'win32' ? 'POSIX executable stubs for the Mac/Linux pilot' : false;
test('exact pilot entry point prepares and cleans separate disposable synthetic workdirs, compares all reports', { skip }, t => {
  const mocks = mockCommands(t);
  const branches = ['baseline', '1/2', '2/2'];
  const reports = [];
  for (const mode of branches) {
    const result = mocks.run(['--local-mobile-pilot', mode]);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    const path = result.stdout.match(/^\[e2e:mobile-pilot-report:success\] (.+)$/m)?.[1];
    assert.ok(path?.startsWith(join(mocks.root, 'care-record-mobile-pilot-report-')));
    reports.push(JSON.parse(readFileSync(path, 'utf8')));
    assert.equal(existsSync(join(mocks.root, 'care-record-mobile-shard-pilot.lock')), false);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-(anonymous|service|value)/);
  }

  const trace = mocks.trace();
  const steps = ['docker', 'docker', 'supabase', 'supabase', 'npm', 'npx', 'supabase'];
  assert.deepEqual(trace.map(row => row.tool), [...steps, ...steps, ...steps]);
  assert.equal(trace.filter(row => row.tool === 'npm').length, 3);
  const starts = trace.filter(row => row.tool === 'supabase' && row.args[0] === 'start');
  assert.equal(starts.length, 3);
  assert.equal(new Set(starts.map(row => row.project)).size, 3);
  assert.equal(new Set(starts.map(row => row.args.at(-1))).size, 3);
  assert.ok(starts.every(row => row.ports.length > 0 && !existsSync(row.args.at(-1))));
  const allPorts = starts.flatMap(row => row.ports);
  assert.equal(new Set(allPorts).size, allPorts.length);
  const stops = trace.filter(row => row.tool === 'supabase' && row.args[0] === 'stop');
  assert.deepEqual(stops.map(row => row.args), starts.map(row => ['stop', '--no-backup', '--workdir', row.args.at(-1)]));
  assert.ok(trace.filter(row => row.tool === 'npm').every(row => row.synthetic && !row.forwarded));

  const playwright = trace.filter(row => row.tool === 'npx');
  assert.equal(playwright.length, 3);
  for (const [index, mode] of branches.entries()) {
    assert.equal(playwright[index].forwarded, false);
    assert.deepEqual(playwright[index].args, ['--no-install', 'playwright', 'test', '--project=mobile-chrome',
      '--workers=1', '--retries=1', '--reporter=json', ...(mode === 'baseline' ? [] : ['--shard=' + mode])]);
  }
  const result = compareE2EShardReports(reports[0], reports.slice(1));
  assert.equal(result.project, 'mobile-chrome');
  assert.equal(result.cases, 3);
  assert.equal(result.skipped, 1);
});

test('invalid or redirected pilot exits before the mocked stack; all remains unsharded', { skip }, t => {
  const mocks = mockCommands(t);
  for (const [args, env] of [
    [['--local-mobile-pilot', '1/3'], {}],
    [['--local-mobile-pilot', 'baseline'], { GITHUB_ACTIONS: 'true' }],
    [['--local-mobile-pilot', '2/2'], { NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.invalid' }],
  ]) {
    assert.equal(mocks.run(args, env).status, 1);
    assert.deepEqual(mocks.trace(), []);
  }

  mocks.setControl({ socket: 'tcp://fixture.invalid:2376' });
  const remote = mocks.run(['--local-mobile-pilot', '1/2']);
  assert.equal(remote.status, 1, remote.stderr);
  assert.deepEqual(mocks.trace().map(row => row.tool), ['docker', 'docker']);
  assert.doesNotMatch(remote.stderr, /fixture\.invalid/);

  // Existing all is not parsed as a pilot, doesn't inspect contexts, and
  // doesn't request a shard or a JSON output override.
  mocks.setControl({ expectPilot: false });
  const regular = mocks.run(['all'], { E2E_PROJECT: 'chromium' });
  assert.equal(regular.status, 0, regular.stderr);
  assert.deepEqual(mocks.trace().slice(2).map(row => row.tool), ['supabase', 'supabase', 'npm', 'npx', 'supabase']);
  const normalPlaywright = mocks.trace().find(row => row.tool === 'npx');
  assert.deepEqual(normalPlaywright.args, ['--no-install', 'playwright', 'test', '--project=chromium']);
  assert.equal(normalPlaywright.output, undefined);
});

test('exact hosted pilot flag launches only the full Mobile shard under an approved synthetic event', { skip }, t => {
  const mocks = mockCommands(t);
  const repo = { full_name: 'shougayaki-1/care-record', private: false };
  const branch = 'dots/issue-395-mobile-ab-20261221';
  const eventPath = join(mocks.root, 'synthetic-pr-event.json');
  const after = 'a'.repeat(40);
  const event = {
    action: 'synchronize', number: 399, before: '06f73c6e4ac5205d62145fe8a3eb373194bdc42e', after, repository: repo, pull_request: {
      draft: true, head: { ref: branch, sha: after, repo }, base: { ref: 'main', repo },
    },
  };
  const env = {
    CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_REPOSITORY: repo.full_name, GITHUB_HEAD_REF: branch, GITHUB_BASE_REF: 'main',
    GITHUB_RUN_ATTEMPT: '1', GITHUB_EVENT_PATH: eventPath,
  };
  writeFileSync(eventPath, JSON.stringify({ ...event, action: 'reopened' }));
  assert.equal(mocks.run(['--github-mobile-pilot', '2/2'], env).status, 1);
  assert.deepEqual(mocks.trace(), []);
  writeFileSync(eventPath, JSON.stringify(event));
  const result = mocks.run(['--github-mobile-pilot', '2/2'], env);
  assert.equal(result.status, 0, result.stderr);
  const call = mocks.trace().find(row => row.tool === 'npx');
  assert.deepEqual(call.args, ['--no-install', 'playwright', 'test', '--project=mobile-chrome',
    '--workers=1', '--retries=1', '--reporter=json', '--shard=2/2']);
  assert.equal(JSON.parse(readFileSync(call.output, 'utf8')).config.shard.current, 2);
});
