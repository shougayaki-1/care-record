import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getReportImageMachineToken } from './reportImageMachineToken';

vi.mock('server-only', () => ({}));

const id = '10000000-0000-4000-8000-000000000005';
const verifier = '10000000-0000-4000-8000-000000000006';
const session = '10000000-0000-4000-8000-000000000007';
const ref = 'abcdefghijklmnopqrst';
const origin = 'https://' + ref + '.supabase.co';
const request = vi.fn();

function response(changes: Record<string, unknown> = {}, userId = id) {
  const iat = Math.floor(Date.now()/1000);
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const t = enc({typ:'JWT',alg:'RS256'}) + '.' + enc({
    sub:id,session_id:session,role:'care_report_image_writer',aud:'authenticated',
    iss:origin+'/auth/v1',iat,exp:iat+3600,...changes,
  }) + '.testSignature';
  return {token:t,response:Response.json({ user:{id:userId}, access_token:t, token_type:'bearer' })};
}

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal('fetch',request);
  vi.stubEnv('CARE_REPORT_IMAGE_WRITER_ENABLED','true');
  vi.stubEnv('CARE_REPORT_IMAGE_AUTH_PROJECT_REF',ref);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',origin);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY','test-publishable');
  vi.stubEnv('CARE_REPORT_IMAGE_WRITER_ID',id);
  vi.stubEnv('CARE_REPORT_IMAGE_WRITER_EMAIL','writer@example.invalid');
  vi.stubEnv('CARE_REPORT_IMAGE_WRITER_PASSWORD','local-fixture-only');
  vi.stubEnv('CARE_REPORT_IMAGE_VERIFIER_ID',verifier);
  vi.stubEnv('CARE_REPORT_IMAGE_VERIFIER_EMAIL','verifier@example.invalid');
  vi.stubEnv('CARE_REPORT_IMAGE_VERIFIER_PASSWORD','different-local-fixture-only');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('issues a fresh writer session for each operation without redirects, caching, or a service credential', async () => {
  const a=response(), b=response({session_id:'10000000-0000-4000-8000-000000000010'});
  request.mockResolvedValueOnce(a.response).mockResolvedValueOnce(b.response);
  await expect(getReportImageMachineToken('writer')).resolves.toBe(a.token);
  await expect(getReportImageMachineToken('writer')).resolves.toBe(b.token);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledWith(origin+'/auth/v1/token?grant_type=password',expect.objectContaining({
    method:'POST',redirect:'error',cache:'no-store',headers:{apikey:'test-publishable','content-type':'application/json'},
  }));
});
it('accepts a separate verifier identity and exact verifier role', async () => {
  const v=response({sub:verifier,role:'care_report_image_verifier'},verifier);
  request.mockResolvedValue(v.response);
  await expect(getReportImageMachineToken('verifier')).resolves.toBe(v.token);
});
it('stops before sending credentials if the expected project differs', async () => {
  vi.stubEnv('CARE_REPORT_IMAGE_AUTH_PROJECT_REF','zyxwvutsrqponmlkjihg');
  await expect(getReportImageMachineToken('writer')).rejects.toThrow('machine authentication unavailable');
  expect(request).not.toHaveBeenCalled();
});
it('stops before lookup when the feature is disabled', async () => {
  vi.stubEnv('CARE_REPORT_IMAGE_WRITER_ENABLED','false');
  await expect(getReportImageMachineToken('writer')).rejects.toThrow('machine authentication unavailable');
  expect(request).not.toHaveBeenCalled();
});
it.each([
  ['ordinary fallback',{role:'authenticated'}],
  ['wrong subject',{sub:verifier}],
  ['wrong project',{iss:'https://other.invalid/auth/v1'}],
  ['absent signed session',{session_id:undefined}],
  ['expired JWT',{exp:1}],
] as const)('fails closed for %s', async (_,changes) => {
  request.mockResolvedValue(response(changes).response);
  await expect(getReportImageMachineToken('writer')).rejects.toThrow('machine authentication unavailable');
});
it('returns generic failure, never the upstream Auth error', async () => {
  request.mockResolvedValue(new Response('private error details',{status:500}));
  await expect(getReportImageMachineToken('writer')).rejects.toThrow(/^Report image machine authentication unavailable$/);
});
