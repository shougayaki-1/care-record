import { createServer } from 'node:net';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalSupabaseEnvironment } from './local-environment.mjs';
import { githubMobilePilotArguments, localMobilePilotArguments, playwrightArguments } from './playwright-arguments.mjs';
import { configureLocalE2E } from './local-config.mjs';
import { e2eApiPath, e2eAppOrigin } from './rewrites.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sourceSupabaseDir = resolve(repoRoot, 'supabase');
const requestedSuite = process.argv[2] ?? 'critical';
const requestedFiles = process.argv.slice(3);

const githubPilotArgs = githubMobilePilotArguments(process.argv.slice(2), process.env,
  () => JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')));
const pilotArgs = githubPilotArgs ?? localMobilePilotArguments(process.argv.slice(2), process.env);
const playwrightArgs = pilotArgs ?? playwrightArguments(requestedSuite, requestedFiles, process.env.E2E_PROJECT);

assertLocalSupabaseEnvironment(process.env, { requireApi: false });

function run(command, args, options = {}) {
  const startedAt = performance.now();
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: options.env ?? process.env,
    stdio: options.inherit ? 'inherit' : 'pipe',
    timeout: options.timeout,
  });
  // Never print status -o env: its output contains the disposable stack's keys.
  if (options.phase) console.log(`[e2e:${options.phase}] ${((performance.now() - startedAt) / 1000).toFixed(1)}s`);

  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = options.omitDetails ? '' : [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${command} ${args.join(' ')} failed${result.status === null ? '' : ` with exit code ${result.status}`}.${details ? `\n${details}` : ''}`);
  }
  return result.stdout ?? '';
}

function initializePilotEnv() {
  // A disposable checkout imposes no fallback from local test variables to a
  // developer's dotenv credentials, even if Next or the CLI loads its defaults.
  const dotenvFiles = ['.env', '.env.local', '.env.production', '.env.production.local', '.env.test', '.env.test.local'];
  if (readdirSync(repoRoot).some(name => dotenvFiles.includes(name))) {
    throw new Error('The Mobile shard pilot requires a disposable checkout without dotenv files.');
  }

  const names = ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE'];
  const env = {
    ...Object.fromEntries(names.filter(name => typeof process.env[name] === 'string')
      .map(name => [name, process.env[name]])),
    TZ: 'UTC',
    NEXT_TELEMETRY_DISABLED: '1',
    npm_config_offline: 'true',
    npm_config_update_notifier: 'false',
    // Match the standard Actions path without propagating runner variables.
    ...(githubPilotArgs ? { SUPABASE_INTERNAL_IMAGE_REGISTRY: 'ghcr.io' } : {}),
  };
  const options = { env, timeout: 5_000, omitDetails: true };
  const context = run('docker', ['context', 'show'], options).trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(context)) {
    throw new Error('Could not identify the current local Docker context.');
  }
  const endpoint = run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}', context], options).trim();
  if (!/^unix:\/\/\/[^\s?#]+$/.test(endpoint)) {
    throw new Error('The Mobile shard pilot only permits a local Unix Docker socket.');
  }
  // Pin the checked socket for the disposable stack. Do not pass credentials,
  // a developer's browser state, or arbitrary Playwright variables onward.
  return { ...env, DOCKER_HOST: endpoint };
}

async function freePort(usedPorts) {
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : undefined;
  await new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
  if (!port || usedPorts.has(port)) return freePort(usedPorts);
  usedPorts.add(port);
  return port;
}

async function writeIsolatedConfig(workdir) {
  const usedPorts = new Set();
  const configPath = resolve(sourceSupabaseDir, 'config.toml');
  let config = configureLocalE2E(readFileSync(configPath, 'utf8'));
  const projectId = `care-record-e2e-${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  config = config.replace(/^project_id\s*=\s*"[^"]+"/m, `project_id = "${projectId}"`);

  const portMatches = [...config.matchAll(/^(\s*(?:port|shadow_port|inspector_port)\s*=\s*)(\d+)(\s*(?:#.*)?)$/gm)];
  const ports = new Map();
  for (const [, , oldPort] of portMatches) {
    if (!ports.has(oldPort)) ports.set(oldPort, await freePort(usedPorts));
  }
  config = config.replace(/^(\s*(?:port|shadow_port|inspector_port)\s*=\s*)(\d+)(\s*(?:#.*)?)$/gm, (_line, prefix, oldPort, suffix) => `${prefix}${ports.get(oldPort)}${suffix}`);

  const supabaseDir = resolve(workdir, 'supabase');
  const migrationsDir = resolve(supabaseDir, 'migrations');
  mkdirSync(migrationsDir, { recursive: true });
  writeFileSync(resolve(supabaseDir, 'config.toml'), config);
  for (const entry of readdirSync(resolve(sourceSupabaseDir, 'migrations'), { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.sql')) {
      copyFileSync(resolve(sourceSupabaseDir, 'migrations', entry.name), resolve(migrationsDir, entry.name));
    }
  }
  const templatesDir = resolve(sourceSupabaseDir, 'templates');
  if (existsSync(templatesDir)) cpSync(templatesDir, resolve(supabaseDir, 'templates'), { recursive: true });
  return projectId;
}

function parseSupabaseEnv(output) {
  const values = {};
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, -1);
      }
    } else if (value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

let workdir;
let projectId;
let exitCode = 1;
let stackStartAttempted = false;
let pilotLock;
let pilotReport;
let childEnv = process.env;
const quietPilotCommands = { omitDetails: Boolean(pilotArgs) };

try {
  if (pilotArgs) {
    childEnv = initializePilotEnv();
    // Existing app URL remains fixed to loopback:3000. Parallel shards need
    // separate network namespaces and checkouts, not two jobs on one host.
    const lock = resolve(tmpdir(), 'care-record-mobile-shard-pilot.lock');
    try {
      mkdirSync(lock, { mode: 0o700 });
    } catch {
      throw new Error('The Mobile shard pilot is already running here or cannot acquire its local lock.');
    }
    pilotLock = lock;
  }
  workdir = mkdtempSync(resolve(tmpdir(), 'care-record-e2e-'));
  projectId = await writeIsolatedConfig(workdir);

  stackStartAttempted = true;
  // UUID project + fresh directory means start applies all migrations exactly once.
  // Disable developer services in the disposable config, rather than relying on
  // CLI-version-specific --exclude aliases. Keep Auth/Storage/Realtime/Mailpit.
  run('supabase', ['start', '--workdir', workdir], { env: childEnv, ...quietPilotCommands, phase: 'database-start' });

  const localConfig = parseSupabaseEnv(run('supabase', ['status', '-o', 'env', '--workdir', workdir], {
    env: childEnv, ...quietPilotCommands,
  }));
  const supabaseEnv = {
    ...childEnv,
    APP_ENV: 'test',
    CI: 'true',
    AI_IMPORT_ENABLED: 'false',
    EXTERNAL_INTEGRATIONS_ENABLED: 'false',
    E2E_TEST_ENV: 'true',
    // Keep browser connections same-origin under the unchanged production CSP.
    NEXT_PUBLIC_SUPABASE_URL: `${e2eAppOrigin}${e2eApiPath}`,
    E2E_SUPABASE_TARGET_URL: localConfig.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: localConfig.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: localConfig.SERVICE_ROLE_KEY,
    SUPABASE_DB_URL: localConfig.DB_URL,
    SUPABASE_MAILPIT_URL: localConfig.MAILPIT_URL || localConfig.INBUCKET_URL,
  };
  assertLocalSupabaseEnvironment(supabaseEnv);
  if (!supabaseEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY || !supabaseEnv.SUPABASE_SERVICE_ROLE_KEY || !supabaseEnv.SUPABASE_DB_URL) {
    throw new Error('Supabase CLI did not return the local API keys and database URL required for E2E tests.');
  }

  // NEXT_PUBLIC_* is embedded at build time. Build only after the disposable DB
  // exists, with the same environment passed to next start and the browser tests.
  run('npm', ['run', 'build'], { env: supabaseEnv, inherit: true, phase: 'production-build' });

  if (pilotArgs) {
    const reportDir = mkdtempSync(resolve(tmpdir(), 'care-record-mobile-pilot-report-'));
    pilotReport = resolve(reportDir, 'results.json');
  }
  const startedAt = performance.now();
  const result = spawnSync('npx', ['--no-install', 'playwright', ...playwrightArgs], {
    cwd: repoRoot,
    env: pilotReport ? { ...supabaseEnv, PLAYWRIGHT_JSON_OUTPUT_FILE: pilotReport } : supabaseEnv,
    stdio: 'inherit',
  });
  console.log(`[e2e:playwright] ${((performance.now() - startedAt) / 1000).toFixed(1)}s`);
  if (result.error) throw result.error;
  exitCode = result.status ?? 1;
  if (pilotReport && exitCode === 0) {
    const report = existsSync(pilotReport) ? lstatSync(pilotReport) : null;
    if (!report?.isFile() || report.size === 0) {
      throw new Error('Playwright did not write the Mobile pilot JSON report.');
    }
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  exitCode = 1;
} finally {
  if (stackStartAttempted && workdir && projectId) {
    try {
      run('supabase', ['stop', '--no-backup', '--workdir', workdir], {
        env: childEnv, ...quietPilotCommands, phase: 'database-stop',
      });
    } catch (error) {
      process.stderr.write(`Supabase cleanup failed for ${projectId}: ${error instanceof Error ? error.message : String(error)}\n`);
      exitCode = exitCode === 0 ? 1 : exitCode;
    }
  }
  try {
    if (workdir) rmSync(workdir, { recursive: true, force: true });
  } finally {
    if (pilotLock) {
      try {
        rmdirSync(pilotLock);
      } catch {
        process.stderr.write('Could not release the local Mobile shard pilot lock.\n');
        exitCode = 1;
      }
    }
  }
}

if (pilotReport && existsSync(pilotReport)) {
  console.log('[e2e:mobile-pilot-report:' + (exitCode === 0 ? 'success' : 'failed') + '] ' + pilotReport);
}
process.exitCode = exitCode;
