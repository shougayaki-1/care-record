import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./run-session-scope-ci.mjs', import.meta.url));
const root = dirname(dirname(dirname(runner)));
const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');

function exercise(t, { remote = false, old = false, wildcard = false, failStart = false, changedConfig = false }) {
  const dir = mkdtempSync('/tmp/care-record-155-runner-mock-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'calls');
  const state = join(dir, 'network');
  const networkId = 'a'.repeat(64);
  writeFileSync(join(bin, 'docker'), `#!${process.execPath}
const fs = require('node:fs');
const [a, b, ...rest] = process.argv.slice(2);
const log = ${JSON.stringify(log)}, state = ${JSON.stringify(state)}, id = ${JSON.stringify(networkId)};
fs.appendFileSync(log, [a, b].join(' ')+'\\n');
if (a === 'context') console.log(${JSON.stringify(remote ? 'tcp://192.0.2.1:2375' : 'unix:///tmp/docker-155-mock.sock')});
else if (a === 'version') console.log(${JSON.stringify(old ? '27.5.0' : '28.0.4')});
else if (a === 'network' && b === 'create') {
  if (rest[0] !== '--driver' || rest[1] !== 'bridge'
      || rest[2] !== '--opt' || rest[3] !== 'com.docker.network.bridge.host_binding_ipv4=127.0.0.1') process.exit(5);
  fs.writeFileSync(state, rest.at(-1)); console.log(id);
} else if (a === 'network' && b === 'inspect') {
  console.log(JSON.stringify([{ Name: fs.readFileSync(state, 'utf8'), Options: {
    'com.docker.network.bridge.host_binding_ipv4': '127.0.0.1'
  }, Containers: { mock: {} } }]));
} else if (a === 'inspect') {
  console.log(JSON.stringify([{ Name: '/supabase_kong_' + fs.readFileSync(state, 'utf8'),
    NetworkSettings: { Ports: { '8000/tcp': [{ HostIp: ${JSON.stringify(wildcard ? '0.0.0.0' : '127.0.0.1')} }] } } }]));
} else if (a === 'network' && b === 'ls') console.log(id);
else if (a === 'network' && b === 'rm' && rest[0] === id) fs.unlinkSync(state);
else process.exit(5);
`, { mode: 0o700 });
  writeFileSync(join(bin, 'supabase'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, 'supabase ' + args[0] + '\\n');
const workdir = args[args.indexOf('--workdir') + 1];
if (process.env.HOME !== workdir + '/home' || process.env.SUPABASE_TELEMETRY_DISABLED !== '1'
    || process.env.DO_NOT_TRACK !== '1' || process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY !== 'ghcr.io') process.exit(9);
const conf = fs.readFileSync(workdir+'/supabase/config.toml','utf8');
const project = args[args.indexOf('--network-id') + 1];
if (!project.startsWith('care-record-155-') || !conf.includes('project_id = "' + project + '"')
    || !conf.includes('[db.seed]') || !/^\\[db\\.seed\\][^[]*enabled = false/m.test(conf)) process.exit(6);
if (args[0] === 'start' && ${failStart}) {
  console.error('synthetic-private-tool-output');
  process.exit(7);
}
if (args[0] === 'stop' && !args.includes('--no-backup')) process.exit(8);
`, { mode: 0o700 });
  let script = runner;
  if (changedConfig) {
    for (const folder of ['scripts/db', 'scripts/e2e', 'supabase']) mkdirSync(join(dir, folder), { recursive: true });
    script = join(dir, 'scripts/db/run-session-scope-ci.mjs');
    cpSync(runner, script);
    cpSync(join(root, 'scripts/e2e/local-config.mjs'), join(dir, 'scripts/e2e/local-config.mjs'));
    const changed = readFileSync(join(root, 'supabase/config.toml'), 'utf8')
      .replace('project_id = "care-record"', 'project_id = "care-record-owner-add-test-123a1"');
    writeFileSync(join(dir, 'supabase/config.toml'), changed);
  }
  const result = spawnSync(process.execPath, [script], {
    cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    encoding: 'utf8', timeout: 15_000,
  });
  return { result, calls: readFileSync(log, 'utf8') };
}

test('does not start any fixture on a remote Docker socket', t => {
  const { result, calls } = exercise(t, { remote: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /confirm local Docker/);
  assert.equal(calls, 'context inspect\n');
});

test('does not attempt to provision with Docker older than the loopback guarantee', t => {
  const { result, calls } = exercise(t, { old: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /check Docker supports loopback isolation/);
  assert.equal(calls, 'context inspect\nversion --format\n');
});

test('rejects a non-local published port before invoking the fixture and cleans up', t => {
  const { result, calls } = exercise(t, { wildcard: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /verify every published port is local before seeding/);
  assert.match(calls, /network create[\s\S]*supabase start[\s\S]*inspect --type[\s\S]*supabase stop[\s\S]*network rm/);
});

test('a failed Supabase startup still triggers scoped cleanup without spilling CLI output', t => {
  const { result, calls } = exercise(t, { failStart: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /start disposable Supabase/);
  assert.doesNotMatch(result.stderr, /synthetic-private-tool-output/);
  assert.doesNotMatch(calls, /^inspect --type/m);
  assert.match(calls, /supabase start[\s\S]*supabase stop[\s\S]*network rm/);
});

test('rejects the temporarily renamed DB project instead of trying to reuse it', t => {
  const { result, calls } = exercise(t, { changedConfig: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /prepare an empty unlinked Supabase project/);
  assert.equal(calls, 'context inspect\nversion --format\n');
});

test('the DB job restores the tracked config after the earlier stack shuts down', () => {
  const job = ci.split('\n  database:\n')[1]?.split('\n  database-upgrade:\n')[0];
  assert.ok(job);
  const rename = job.indexOf('s/^project_id');
  const stop = job.indexOf('run: supabase stop --no-backup');
  const restore = job.indexOf('run: git restore --source=HEAD --worktree -- supabase/config.toml');
  const http = job.indexOf('run: node scripts/db/run-session-scope-ci.mjs');
  assert.ok(rename >= 0 && stop > rename && restore > stop && http > restore);
});
