// Shared by #154/#155: fail closed before seeding a disposable Supabase.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

class CheckFailure extends Error {}

export function requireCheck(valid, label) {
  if (!valid) throw new CheckFailure(label);
}

function localCommand(executable, args, label, input) {
  try {
    return execFileSync(executable, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 20_000, killSignal: 'SIGKILL' }).trim();
  } catch {
    throw new CheckFailure(label); // Command output may contain local credentials.
  }
}

export function checked(result, label) {
  requireCheck(!result.error, label);
  return result.data;
}

function id(value) {
  requireCheck(typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value), 'Invalid synthetic fixture identifier');
  return value;
}

export function openDisposableSupabase(issue, workdirArgument) {
  requireCheck([154, 155].includes(issue), 'Only the dedicated authorization fixtures are supported.');
  const workdir = realpathSync(workdirArgument ?? '.');
  requireCheck(/^\/(?:private\/)?tmp\/[^/]+(?:\/[^/]+)*$/.test(workdir), 'Use a dedicated temporary workdir.');
  const supabaseDir = join(workdir, 'supabase');
  const project = readFileSync(join(supabaseDir, 'config.toml'), 'utf8')
    .match(/^project_id\s*=\s*"(care-record-(?:154|155)-[a-z0-9]{6,20})"\s*$/m)?.[1];
  requireCheck(project?.startsWith(`care-record-${issue}-`), `Use a dedicated care-record-${issue}-<suffix> project.`);
  for (const name of ['project-ref', 'linked-project.json', 'pooler-url']) {
    requireCheck(!existsSync(join(supabaseDir, '.temp', name)), 'The fixture cannot run in a linked project.');
  }
  const dockerHost = process.env.DOCKER_HOST || localCommand('docker',
    ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], 'Cannot confirm local Docker.');
  requireCheck(dockerHost.startsWith('unix:///'), 'A local Unix Docker socket is required.');
  const docker = (args, label, input) => localCommand('docker', ['--host', dockerHost, ...args], label, input);

  const gateway = `supabase_kong_${project}`;
  const bindings = JSON.parse(docker(['inspect', '--type', 'container', '--format',
    '{{json .NetworkSettings.Ports}}', gateway], 'The dedicated gateway is not running.'));
  const listener = bindings['8000/tcp'];
  requireCheck(listener?.length === 1 && listener[0].HostIp === '127.0.0.1'
    && Object.values(bindings).flat().filter(Boolean).every(binding => binding.HostIp === '127.0.0.1'),
  'The dedicated gateway must listen on loopback only.');
  const origin = `http://127.0.0.1:${listener[0].HostPort}`;
  const settings = JSON.parse(localCommand(process.env.SUPABASE_CLI || 'supabase',
    ['status', '--workdir', workdir, '-o', 'json'], 'The dedicated Supabase stack is not healthy.'));
  requireCheck(settings.API_URL === origin && settings.ANON_KEY && settings.SERVICE_ROLE_KEY,
    'Supabase credentials must come from the same local gateway.');
  const database = `supabase_db_${project}`;
  const sql = (input) => docker(['exec', '-i', database, 'psql',
    '-U', 'postgres', '-d', 'postgres', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'],
  'Synthetic fixture SQL failed.', input);
  requireCheck(sql(`
    select not exists (select from auth.users)
       and not exists (select from public.organizations)
       and not exists (select from storage.objects)
       and exists (select from storage.buckets where id='report-images' and public is false);
  `) === 't', 'Use a fresh unseeded stack with a private report-images bucket.');

  function loopbackFetch(input, options) {
    const url = new URL(input instanceof Request ? input.url : input);
    requireCheck(url.origin === origin && !url.username && !url.password, 'Non-local request blocked.');
    return fetch(input, { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  }

  const makeClient = (key) => createClient(origin, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: loopbackFetch },
  });
  const setup = makeClient(settings.SERVICE_ROLE_KEY);
  const createFixtureAccount = async (label) => {
    const email = `${label}-${randomUUID()}@example.invalid`;
    const password = `Aa1!${randomBytes(24).toString('hex')}`;
    const { user } = checked(await setup.auth.admin.createUser({ email, password, email_confirm: true }),
      'Synthetic user creation failed.');
    const userId = id(user?.id);
    const signIn = async () => {
      const api = makeClient(settings.ANON_KEY);
      const { session } = checked(await api.auth.signInWithPassword({ email, password }), 'Synthetic password sign-in failed.');
      requireCheck(session?.user.id === userId && session?.access_token, 'The local user and session must match.');
      const { session_id, role, sub } = JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url'));
      requireCheck(role === 'authenticated' && sub === userId, 'Use an ordinary authenticated session.');
      return { api, user: userId, session: id(session_id), hash: createHash('sha256').update(session.access_token).digest('hex') };
    };
    return { signIn };
  };
  // Only the already-validated disposable DB can hold a lock for the real HTTP caller.
  // No arbitrary shell, environment, connection string, or SQL is accepted externally.
  function openSqlLockConnection() {
    const child = spawn('docker', ['--host', dockerHost, 'exec', '-i', database, 'psql',
      '-U', 'postgres', '-d', 'postgres', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'],
    { stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.resume(); // Never emit fixture SQL or credentials.
    child.stdin.on('error', () => {});
    const finished = new Promise(resolve => {
      child.once('error', () => resolve(null));
      child.once('close', resolve);
    });
    return { child, finished };
  }
  return { sql, loopbackFetch, setup, createFixtureAccount, openSqlLockConnection };
}

export function syntheticWebp() {
  // Generated solid-colour 2×2 lossless WebP.
  return Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQwMIXpP+BiOh/AAA=', 'base64');
}

export function reportFixtureFailure(error) {
  // Do not print raw HTTP bodies, URLs, tokens, SQL or stack traces.
  const message = error instanceof CheckFailure ? error.message : 'Unexpected error (details withheld).';
  console.error(`FAIL: ${message}`);
  process.exitCode = 1;
}
