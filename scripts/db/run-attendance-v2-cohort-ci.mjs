// Gate0–1 only: dedicated ephemeral full stack for a reusable V2 cohort.
// No V2 formal mode, private authority or external service is enabled.
import { createServer } from 'node:net';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureLocalE2E } from '../e2e/local-config.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const project = `care-record-v2-cohort-${suffix}`;
const runOwner = `${process.env.GITHUB_RUN_ID}:${process.env.GITHUB_RUN_ATTEMPT}`;
const ownerLabel = 'care-record.cohort-owner';
const hostBinding = 'com.docker.network.bridge.host_binding_ipv4';
const safeEnvironment = Object.fromEntries(
  ['PATH', 'HOME', 'TMPDIR', 'SYSTEMROOT', 'GITHUB_ACTIONS', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT'].filter(key => process.env[key]).map(key => [key, process.env[key]]),
);
const source = resolve(root, 'supabase');
let stage = 'confirm local Docker';
let env = safeEnvironment;
let workdir;
let networkId;
let startAttempted = false;
let cleanupFailed = false;
let exitCode = 1;

function run(command, args, { inherit = false, timeout = 30_000 } = {}) {
  const result = spawnSync(command, args, {
    cwd: workdir ?? '/tmp', env, encoding: 'utf8',
    stdio: ['ignore', inherit ? 'inherit' : 'pipe', inherit ? 'inherit' : 'pipe'],
    timeout, killSignal: 'SIGKILL',
  });
  // Don't print tool output (e.g., status/start can emit disposable credentials).
  if (result.error || result.status !== 0) throw new Error(stage);
  return result.stdout?.trim();
}

async function localPorts(config) {
  const portLine = /^([ \t]*(?:port|shadow_port|inspector_port)[ \t]*=[ \t]*)(\d+)([ \t]*(?:#.*)?)$/gm;
  const sourcePorts = [...new Set([...config.matchAll(portLine)].map(([, , port]) => port))];
  const listeners = [];
  try {
    const replacements = new Map();
    for (const sourcePort of sourcePorts) {
      const server = createServer();
      listeners.push(server);
      await new Promise((success, failure) => {
        server.once('error', failure);
        server.listen(0, '127.0.0.1', success);
      });
      replacements.set(sourcePort, server.address().port);
    }
    return config.replace(portLine, (_match, prefix, port, suffix) => `${prefix}${replacements.get(port)}${suffix}`);
  } finally {
    await Promise.all(listeners.map(server => new Promise(done => server.close(done))));
  }
}

try {
  if (process.env.GITHUB_ACTIONS !== 'true' || !/^\d+$/.test(process.env.GITHUB_RUN_ID ?? '') || !/^\d+$/.test(process.env.GITHUB_RUN_ATTEMPT ?? '')) throw new Error(stage);
  const socket = run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (!/^unix:\/\/\/[^\s]+$/.test(socket)) throw new Error(stage);
  env = { ...safeEnvironment, DOCKER_HOST: socket };

  stage = 'check Docker supports loopback isolation';
  const version = run('docker', ['version', '--format', '{{.Server.Version}}']);
  if (Number(version.match(/^(\d+)\./)?.[1] ?? 0) < 28) throw new Error(stage);

  stage = 'prepare an empty unlinked Supabase project';
  workdir = mkdtempSync('/tmp/care-record-v2-cohort-ci-');
  const isolatedHome = join(workdir, 'home');
  mkdirSync(isolatedHome, { mode: 0o700 });
  // Public registry only. Do not load the user's cloud profiles or report telemetry.
  env = { ...env, HOME: isolatedHome, DO_NOT_TRACK: '1', SUPABASE_TELEMETRY_DISABLED: '1',
    SUPABASE_INTERNAL_IMAGE_REGISTRY: 'ghcr.io' };
  const workSupabase = join(workdir, 'supabase');
  mkdirSync(workSupabase, { mode: 0o700 });
  let config = configureLocalE2E(readFileSync(join(source, 'config.toml'), 'utf8'));
  if (!/^project_id\s*=\s*"care-record"\s*$/m.test(config)) throw new Error(stage);
  config = config.replace(/^project_id\s*=\s*"care-record"\s*$/m, `project_id = "${project}"\n`);
  writeFileSync(join(workSupabase, 'config.toml'), await localPorts(config), { mode: 0o600 });
  cpSync(join(source, 'migrations'), join(workSupabase, 'migrations'), { recursive: true });
  cpSync(join(source, 'templates'), join(workSupabase, 'templates'), { recursive: true });

  if (existsSync(join(workdir, '.env')) || existsSync(join(workSupabase, '.env'))) throw new Error(stage);
  stage = 'create the dedicated local Docker network';
  const id = run('docker', ['network', 'create', '--driver', 'bridge', '--internal', '--label', `${ownerLabel}=${runOwner}`, '--label', `care-record.cohort-project=${project}`, '--opt', `${hostBinding}=127.0.0.1`, project]);
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error(stage);
  networkId = id;
  const [network] = JSON.parse(run('docker', ['network', 'inspect', networkId]));
  if (network.Id !== networkId || network.Name !== project || network.Internal !== true || network.Labels?.[ownerLabel] !== runOwner || network.Labels?.['care-record.cohort-project'] !== project || network.Options?.[hostBinding] !== '127.0.0.1') throw new Error(stage);

  // Require no preexisting project resources before the CLI can start.
  const inventoryArgs = ['--filter', `label=com.supabase.cli.project=${project}`];
  const nameFilter = ['--filter', `name=${project}`];
  if (run('docker',['ps','-aq',...inventoryArgs]) || run('docker',['ps','-aq',...nameFilter])
    || run('docker',['volume','ls','-q',...inventoryArgs]) || run('docker',['volume','ls','-q',...nameFilter])) throw new Error(stage);
  stage = 'start disposable Supabase';
  startAttempted = true;
  const supabase = [
    '--workdir', workdir, '--network-id', project,
  ];
  run('supabase', ['start', ...supabase], { timeout: 8 * 60_000 });

  stage = 'verify every published port is local before seeding';
  const [started] = JSON.parse(run('docker', ['network', 'inspect', networkId]));
  if(started.Id!==networkId||started.Internal!==true||started.Labels?.[ownerLabel]!==runOwner) throw new Error(stage);
  const containers = Object.keys(started.Containers ?? {});
  if (!containers.length) throw new Error(stage);
  const inspections = JSON.parse(run('docker', ['inspect', '--type', 'container', ...containers]));
  if (!inspections.some(container => container.Name === `/supabase_kong_${project}`)
    || inspections.some(container => Object.values(container.NetworkSettings.Ports ?? {}).flat()
      .some(binding => binding && binding.HostIp !== '127.0.0.1'))) throw new Error(stage);

  // Bind child admission to this exact launcher-owned network, not a name match.
  env = {...env, CARE_RECORD_COHORT_NETWORK_ID: networkId, CARE_RECORD_COHORT_PROJECT: project};
  stage = 'run the synthetic V1 enrollment gate';
  run(process.execPath, [join(root,'scripts/db/attendance-v2-cohort-gate01.mjs'), workdir],
    { inherit: true, timeout: 2 * 60_000 });
  exitCode = 0;
} catch {
  console.error(`FAIL: V2 cohort could not ${stage} (details withheld).`);
} finally {
  if (startAttempted) {
    try {
      run('supabase', ['stop', '--no-backup', '--workdir', workdir, '--network-id', project], { timeout: 60_000 });
    } catch { cleanupFailed = true; }
  }
  if (networkId) {
    try {
      // The CLI may already have removed the dedicated network.
      const live = run('docker', ['network', 'ls', '--no-trunc', '--filter', `id=${networkId}`, '--format', '{{.ID}}']);
      if (live === networkId) run('docker', ['network', 'rm', networkId]);
      else if (live) throw new Error('Unexpected network listing');
    } catch { cleanupFailed = true; }
  }
  if (startAttempted) {
    try {
      const labels=['--filter', `label=com.supabase.cli.project=${project}`];
      const names=['--filter', `name=${project}`];
      if (run('docker',['ps','-aq',...labels]) || run('docker',['ps','-aq',...names])
        || run('docker',['volume','ls','-q',...labels]) || run('docker',['volume','ls','-q',...names])) throw new Error('Scoped resources remain');
    } catch { cleanupFailed=true; }
  }
  if (cleanupFailed) console.error(`FAIL: V2 cohort disposable cleanup incomplete for ${project}.`);
  else if (workdir) rmSync(workdir, { recursive: true, force: true });
}
process.exitCode = cleanupFailed ? 1 : exitCode;
