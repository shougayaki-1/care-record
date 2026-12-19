// API integration check for #154. Run only with a newly started disposable
// Supabase stack on this machine, without seed data or a linked remote project.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';

class CheckFailure extends Error {}

function requireCheck(valid, label) {
  if (!valid) throw new CheckFailure(label);
}

function localCommand(executable, args, label, input) {
  try {
    return execFileSync(executable, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 20_000, killSignal: 'SIGKILL' }).trim();
  } catch {
    throw new CheckFailure(label); // Command output may contain local credentials.
  }
}

function checked(result, label) {
  requireCheck(!result.error, label);
  return result.data;
}

function id(value) {
  requireCheck(typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value), 'Invalid synthetic fixture identifier');
  return value;
}

async function main() {
  const workdir = realpathSync(process.argv[2] ?? '.');
  requireCheck(/^\/(?:private\/)?tmp\/[^/]+(?:\/[^/]+)*$/.test(workdir), 'Use a dedicated temporary workdir.');
  const supabaseDir = join(workdir, 'supabase');
  const project = readFileSync(join(supabaseDir, 'config.toml'), 'utf8')
    .match(/^project_id\s*=\s*"(care-record-154-[a-z0-9]{6,20})"\s*$/m)?.[1];
  requireCheck(project, 'Use a dedicated care-record-154-<suffix> project.');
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
  const makeFixtureUser = async (label) => {
    const email = `${label}-${randomUUID()}@example.invalid`;
    const password = `Aa1!${randomBytes(24).toString('hex')}`;
    const { user } = checked(await setup.auth.admin.createUser({ email, password, email_confirm: true }),
      'Synthetic user creation failed.');
    const api = makeClient(settings.ANON_KEY);
    const { session } = checked(await api.auth.signInWithPassword({ email, password }), 'Synthetic password sign-in failed.');
    requireCheck(session?.user.id === user?.id && session?.access_token, 'The local user and session must match.');
    const { session_id, role, sub } = JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url'));
    requireCheck(role === 'authenticated' && sub === user.id, 'Use an ordinary authenticated session.');
    return { api, user: id(user.id), session: id(session_id), hash: createHash('sha256').update(session.access_token).digest('hex') };
  };
  const owner = await makeFixtureUser('boundary-owner');
  const admin = await makeFixtureUser('boundary-platform-admin');
  const [org, client, report, image, draft] = Array.from({ length: 5 }, () => randomUUID());
  const path = `${org}/${report}/${image}.webp`;
  sql(`
    begin;
    insert into public.organizations(id,name) values ('${org}','Synthetic organization');
    insert into public.profiles(id,name,role) values
      ('${owner.user}','Synthetic owner',null), ('${admin.user}','Synthetic admin','super_admin')
      on conflict (id) do update set name=excluded.name,role=excluded.role;
    insert into public.organization_members(organization_id,user_id,role) values ('${org}','${owner.user}','owner');
    insert into public.staffs(organization_id,user_id,name) values ('${org}','${owner.user}','Synthetic staff');
    insert into public.clients(id,organization_id,name) values ('${client}','${org}','Synthetic client');
    insert into public.reports(id,client_id,helper_id) values ('${report}','${client}','${owner.user}');
    insert into public.report_values(report_id,data) values ('${report}','{"note":"synthetic-boundary"}');
    insert into public.report_images(id,report_id,storage_path) values ('${image}','${report}','${path}');
    insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
      ('${owner.hash}','${owner.session}','${owner.user}',now(),now()+interval '1 hour'),
      ('${admin.hash}','${admin.session}','${admin.user}',now(),now()+interval '1 hour');
    commit;
  `);
  // A generated solid-colour 2×2 lossless WebP. Fixture upload uses the
  // disposable setup client only; application writer/rollout is not under test.
  const webp = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQwMIXpP+BiOh/AAA=', 'base64');
  checked(await setup.storage.from('report-images').upload(path, webp, { contentType: 'image/webp' }),
    'Synthetic WebP setup failed.');
  const role = checked(await admin.api.from('profiles').select('role').eq('id', admin.user).single(),
    'Positive control: the synthetic admin can read their own role.');
  requireCheck(role.role === 'super_admin', 'Fixture user must be a super-admin.');
  requireCheck(sql(`select count(*) from public.organization_members where user_id='${admin.user}'`) === '0',
    'Fixture administrator must have no organization membership.');

  const reads = [
    ['clients', 'id', client, 'id,name', { id: client, name: 'Synthetic client' }],
    ['reports', 'id', report, 'id,client_id', { id: report, client_id: client }],
    ['report_values', 'report_id', report, 'report_id,data', { report_id: report, data: { note: 'synthetic-boundary' } }],
    ['report_images', 'report_id', report, 'id,storage_path', { id: image, storage_path: path }],
  ];
  for (const [table, column, value, fields, expected] of reads) {
    const rows = checked(await owner.api.from(table).select(fields).eq(column, value), `Owner REST ${table} failed.`);
    requireCheck(rows.length === 1 && Object.entries(expected).every(([key, entry]) =>
      JSON.stringify(rows[0][key]) === JSON.stringify(entry)), `Owner REST ${table} did not return the exact synthetic fixture.`);
    const hidden = checked(await admin.api.from(table).select(fields).eq(column, value), `Admin REST ${table} failed.`);
    requireCheck(hidden.length === 0, `Non-member platform admin must not see ${table} rows.`);
  }
  console.log('PASS: REST owner allow / non-member super-admin deny for clients, reports, values and images');

  const loaded = { p_organization_id: org, p_draft_key: draft };
  const saved = checked(await owner.api.rpc('save_report_autosave_authorized', {
    ...loaded, p_client_id: client, p_report_id: report, p_base_content_revision: 0, p_autosave_revision: 1,
    p_payload: { note: 'synthetic-draft' },
  }), 'Owner draft setup failed.');
  requireCheck(saved?.saved === true, 'Owner must be able to save the synthetic draft.');
  const ownerDraft = checked(await owner.api.rpc('load_report_autosave_authorized', loaded), 'Owner RPC load failed.');
  requireCheck(ownerDraft?.payload?.note === 'synthetic-draft' && ownerDraft.report_id === report,
    'Owner RPC must return the fixture draft.');
  const adminDraft = checked(await admin.api.rpc('load_report_autosave_authorized', loaded), 'Admin RPC response failed.');
  requireCheck(adminDraft === null, 'Non-member platform admin must not read the fixture draft via RPC.');
  console.log('PASS: RPC owner reads draft / non-member super-admin sees no draft');

  const ownerStorage = owner.api.storage.from('report-images');
  const adminStorage = admin.api.storage.from('report-images');
  const signed = checked(await ownerStorage.createSignedUrl(path, 300), 'Owner image signing failed.');
  const downloaded = await loopbackFetch(signed.signedUrl);
  requireCheck(downloaded.ok && Buffer.from(await downloaded.arrayBuffer()).equals(webp),
    'Owner signed URL must return the original fixture bytes.');
  const rejected = await adminStorage.createSignedUrl(path, 300);
  requireCheck(rejected.data === null && [400, 403, 404].includes(Number(rejected.error?.statusCode)),
    'Non-member platform admin must receive a Storage denial and no signed URL.');
  console.log('PASS: Storage owner signs/downloads exact WebP bytes / non-member super-admin cannot sign');

  // Separate test uses a short lifetime; this does not wait five minutes or
  // establish the behaviour of a signed URL after any real account changes.
  const short = checked(await ownerStorage.createSignedUrl(path, 4), 'Short-lived owner signing failed.');
  const beforeExpiry = await loopbackFetch(short.signedUrl, { cache: 'no-store' });
  requireCheck(beforeExpiry.ok && Buffer.from(await beforeExpiry.arrayBuffer()).equals(webp),
    'The short-lived URL must fetch the fixture before expiry.');
  await delay(5_000);
  const afterExpiry = await loopbackFetch(short.signedUrl, { cache: 'no-store' });
  requireCheck([400, 403, 404].includes(afterExpiry.status), 'The same short-lived URL must expire.');
  console.log('PASS: test signed URL works before and is denied after the 4-second lifetime');
}

main().catch((error) => {
  // Do not print raw HTTP bodies, URLs, tokens, SQL or stack traces.
  const message = error instanceof CheckFailure ? error.message : 'Unexpected error (details withheld).';
  console.error(`FAIL: ${message}`);
  process.exitCode = 1;
});
