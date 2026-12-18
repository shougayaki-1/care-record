import 'server-only';

type MachineKind = 'writer' | 'verifier';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROJECT_REF = /^[a-z]{20}$/;
const ROLES = {
  writer: 'care_report_image_writer',
  verifier: 'care_report_image_verifier',
} as const;
const EXPIRY_MARGIN_MS = 60_000;
const timeoutMs = 7_500;

function unavailable(): Error {
  // No account, Auth response, token or configuration details in logs or responses.
  return new Error('Report image machine authentication unavailable');
}

function config(kind: MachineKind) {
  if (process.env.CARE_REPORT_IMAGE_WRITER_ENABLED !== 'true') throw unavailable();
  const id = kind === 'writer' ? process.env.CARE_REPORT_IMAGE_WRITER_ID : process.env.CARE_REPORT_IMAGE_VERIFIER_ID;
  const email = kind === 'writer' ? process.env.CARE_REPORT_IMAGE_WRITER_EMAIL : process.env.CARE_REPORT_IMAGE_VERIFIER_EMAIL;
  const password = kind === 'writer' ? process.env.CARE_REPORT_IMAGE_WRITER_PASSWORD : process.env.CARE_REPORT_IMAGE_VERIFIER_PASSWORD;
  const otherId = kind === 'writer' ? process.env.CARE_REPORT_IMAGE_VERIFIER_ID : process.env.CARE_REPORT_IMAGE_WRITER_ID;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const project = process.env.CARE_REPORT_IMAGE_AUTH_PROJECT_REF;
  // The repository's browser E2E uses a same-origin Next.js proxy. Machine
  // sign-in is server-only and must still validate the real disposable issuer.
  const isLocalE2E = process.env.APP_ENV === 'test' && process.env.E2E_TEST_ENV === 'true' && project === 'local';
  const raw = isLocalE2E ? process.env.E2E_SUPABASE_TARGET_URL : process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!id || !UUID.test(id) || !otherId || !UUID.test(otherId) || id === otherId
    || !email || !password || !key || !raw || email !== email.trim()) throw unavailable();
  let url: URL;
  try { url = new URL(raw); } catch { throw unavailable(); }
  const local = process.env.APP_ENV === 'test' && project === 'local'
    && url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]');
  const hosted = Boolean(project && PROJECT_REF.test(project)
    && url.protocol === 'https:' && url.hostname === project + '.supabase.co' && !url.port);
  if ((!local && !hosted) || url.pathname !== '/' || url.username || url.password || url.search || url.hash) throw unavailable();
  return { id, email, password, key, origin: url.origin, role: ROLES[kind] };
}

function parseJwtCredentials(response: unknown, c: ReturnType<typeof config>, now: number): string {
  if (!response || typeof response !== 'object') throw unavailable();
  const data = response as { access_token?: unknown; token_type?: unknown; user?: { id?: unknown } };
  const t = data.access_token;
  if (typeof t !== 'string' || t.length > 8192 || data.user?.id !== c.id
    || typeof data.token_type !== 'string' || data.token_type.toLowerCase() !== 'bearer'
    || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(t)) throw unavailable();
  // The token came directly from the configured Auth issuer over TLS. These
  // claim checks prevent wrong-role fallback; Supabase Storage independently
  // verifies its signature and the operation-scoped grant on every request.
  let claims: { sub?: unknown; iss?: unknown; aud?: unknown; role?: unknown; exp?: unknown; iat?: unknown; session_id?: unknown };
  try { claims = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8')); } catch { throw unavailable(); }
  const aud = claims?.aud;
  if (claims?.sub !== c.id || claims?.role !== c.role || claims?.iss !== c.origin + '/auth/v1'
    || !(aud === 'authenticated' || (Array.isArray(aud) && aud.length === 1 && aud[0] === 'authenticated'))
    || typeof claims.session_id !== 'string' || !UUID.test(claims.session_id)
    || typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp)
    || typeof claims.iat !== 'number' || !Number.isSafeInteger(claims.iat)
    || claims.exp * 1000 <= now + EXPIRY_MARGIN_MS || claims.iat * 1000 > now + 30_000
    || claims.exp <= claims.iat || claims.exp - claims.iat > 3660) throw unavailable();
  return t;
}

async function issue(c: ReturnType<typeof config>): Promise<string> {
  try {
    const result = await fetch(c.origin + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { apikey: c.key, 'content-type': 'application/json' },
      body: JSON.stringify({ email: c.email, password: c.password }),
    });
    if (!result.ok) throw unavailable();
    return parseJwtCredentials(await result.json(), c, Date.now());
  } catch {
    throw unavailable();
  }
}

export async function getReportImageMachineToken(kind: MachineKind): Promise<string> {
  // The DB binds this Auth-issued session to one operation. Do not cache
  // sessions, share them across requests, refresh them, or persist refresh tokens.
  return issue(config(kind));
}
