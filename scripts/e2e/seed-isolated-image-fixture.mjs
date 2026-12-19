import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

export async function seedIsolatedImageFixture(env, projectId) {
  if (env.APP_ENV !== 'test' || env.E2E_TEST_ENV !== 'true' ||
      !/^care-record-e2e-[a-f0-9]{10}$/.test(projectId)) throw Error('image fixture: refuse non-disposable context');
  const direct = new URL(env.E2E_SUPABASE_TARGET_URL);
  if (direct.protocol !== 'http:' || direct.hostname !== '127.0.0.1' || direct.pathname !== '/' ||
      !direct.port || direct.username || direct.password || direct.search || direct.hash)
    throw Error('image fixture: refuse non-loopback target');
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  const prepared = {};
  for (const purpose of ['writer', 'verifier']) {
    const email = `synthetic-image-${purpose}-${randomUUID()}@example.com`;
    const password = `LocalOnly!${randomUUID()}`;
    const response = await fetch(new URL('/auth/v1/admin/users', direct), {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, email_confirm: true }),
    });
    if (!response.ok) throw Error('image fixture: local Auth provisioning failed');
    const data = await response.json();
    if (data.email !== email || !uuid.test(data.id)) throw Error('image fixture: invalid local Auth result');
    prepared[purpose] = { id: data.id, email, password };
  }
  if (prepared.writer.id === prepared.verifier.id) throw Error('image fixture: isolated identities required');
  const db = `supabase_db_${projectId}`;
  const config = spawnSync('docker', ['exec', '-i', db, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'],
    { input: `begin;
insert into private.report_image_machine_accounts(user_id,purpose,enabled) values
  ('${prepared.writer.id}','writer',true), ('${prepared.verifier.id}','verifier',true);
update private.report_image_machine_config set active = true where singleton and not active;
select (select count(*) from private.report_image_machine_accounts where enabled) || '|' ||
  (select active::text from private.report_image_machine_config where singleton) || '|' ||
  (select count(*) from storage.buckets where id = 'report-images' and not public) || '|' ||
  (select count(*) from public.organization_members where user_id in ('${prepared.writer.id}', '${prepared.verifier.id}')) || '|' ||
  pg_has_role('authenticator', 'care_report_image_writer', 'MEMBER')::text || '|' ||
  pg_has_role('authenticator', 'care_report_image_verifier', 'MEMBER')::text;
commit;`, encoding: 'utf8', timeout: 12000 });
  if (config.status !== 0 || config.stdout.trim() !== '2|true|1|0|true|true') throw Error('image fixture: local writer, verifier or private bucket not confirmed');

  const credentials = {
    CARE_REPORT_IMAGE_AUTH_PROJECT_REF: 'local',
    CARE_REPORT_IMAGE_WRITER_ENABLED: 'true',
    CARE_REPORT_IMAGE_RECOVERY_ENABLED: 'false',
    CARE_RECORD_ATTACHMENT_PROOF_LOCAL: 'true',
  };
  for (const [kind, account] of Object.entries(prepared)) {
    for (const [key, value] of Object.entries(account)) credentials[`CARE_REPORT_IMAGE_${kind.toUpperCase()}_${key.toUpperCase()}`] = value;
    const response = await fetch(new URL('/auth/v1/token?grant_type=password', direct), {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
      headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ email: account.email, password: account.password }),
    });
    if (!response.ok) throw Error('image fixture: genuine local Auth sign-in failed');
    const session = await response.json();
    let claims;
    try { claims = JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url').toString('utf8')); }
    catch { throw Error('image fixture: local Auth response unavailable'); }
    const now = Date.now();
    const aud = claims.aud;
    if (session.user?.id !== account.id || claims.sub !== account.id || claims.iss !== direct.origin + '/auth/v1' ||
        claims.role !== `care_report_image_${kind}` || !uuid.test(claims.session_id) ||
        session.token_type?.toLowerCase() !== 'bearer' ||
        !(aud === 'authenticated' || (Array.isArray(aud) && aud.length === 1 && aud[0] === 'authenticated')) ||
        !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) ||
        claims.iat * 1000 > now + 30_000 || claims.exp * 1000 <= now + 60_000 ||
        claims.exp <= claims.iat || claims.exp - claims.iat > 3660)
      throw Error('image fixture: unexpected role or local Auth issuer');
  }
  console.log('[image:preflight] private bucket, genuine dedicated writer and verifier, loopback issuer confirmed');
  return credentials;
}
