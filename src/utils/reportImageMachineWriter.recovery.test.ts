import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.generated';
import { recoverReportImageThroughMachine } from './reportImageMachineWriter';

const fixture = vi.hoisted(() => ({ token: vi.fn(), verifierRpc: vi.fn(), newClient: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./reportImageMachineToken', () => ({ getReportImageMachineToken: fixture.token }));
vi.mock('@supabase/supabase-js', () => ({ createClient: fixture.newClient }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const reservationId = uuid(1), organizationId = uuid(2), reportId = uuid(3), actorId = uuid(4);
const actorSessionId = uuid(5), writerGrantId = uuid(6), verifierSession = uuid(7), attemptId = uuid(8);
const verifiedImageId = uuid(9);
const bytes = Buffer.from('synthetic normalized WebP bytes stub');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const intent = { reservationId, organizationId, reportId, actorId, actorSessionId, writerGrantId, sha256, byteLength: bytes.length };
const fetchMock = vi.fn();
const rpc = vi.fn();
const actor = { rpc } as unknown as SupabaseClient<Database>;
const input = { actor, actorId, actorSessionId, organizationId, reportId, attemptId };
const args = { p_organization: organizationId, p_report: reportId, p_attempt: attemptId };
const token = 'fixture.' + Buffer.from(JSON.stringify({ session_id: verifierSession })).toString('base64url') + '.signature';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://isolated-test.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'synthetic publishable key');
  vi.stubGlobal('fetch', fetchMock);
  fixture.token.mockResolvedValue(token);
  fixture.newClient.mockReturnValue({ rpc: fixture.verifierRpc });
  fixture.verifierRpc.mockImplementation(async (fn: string) => ({
    error: null, data: fn === 'read_report_image_machine_recovery_intent' ? intent : true,
  }));
  fetchMock.mockResolvedValue(new Response(bytes, { headers: { 'content-type': 'image/webp' } }));
  rpc.mockImplementation(async (fn: string) => ({
    error: null,
    data: fn === 'get_report_image_machine_attempt' ? 'recoverable'
      : fn === 'begin_report_image_machine_recovery' ? true : verifiedImageId,
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('uses only a dedicated verifier to check bytes of the original object and during finalization only sends the attempt', async () => {
  await expect(recoverReportImageThroughMachine(input)).resolves.toBe('published');
  expect(fixture.token).toHaveBeenCalledExactlyOnceWith('verifier');
  expect(rpc.mock.calls).toEqual([
    ['get_report_image_machine_attempt', args],
    ['begin_report_image_machine_recovery', { ...args, p_verifier_session: verifierSession }],
    ['finalize_report_image_machine_recovery', args],
  ]);
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    'https://isolated-test.invalid/storage/v1/object/authenticated/report-images/' + organizationId + '/' + reportId + '/' + reservationId + '.webp',
    expect.objectContaining({ redirect: 'error', cache: 'no-store', headers: expect.objectContaining({ authorization: 'Bearer ' + token }) }),
  );
  expect(fixture.verifierRpc.mock.calls).toEqual([
    ['read_report_image_machine_recovery_intent'],
    ['attest_report_image_machine_recovery', { p_reservation: reservationId, p_sha: sha256, p_size: bytes.length }],
  ]);
});

it.each(['published', 'waiting', 'unverified'] as const)('returns authorized state %s without issuing credentials or writing data', async state => {
  rpc.mockResolvedValueOnce({ data: state, error: null });
  await expect(recoverReportImageThroughMachine(input)).resolves.toBe(state);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('get_report_image_machine_attempt', args);
  expect(fixture.token).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('can complete an already attested operation without reading Storage or creating another lease', async () => {
  rpc.mockResolvedValueOnce({ data: 'attested', error: null });
  await expect(recoverReportImageThroughMachine(input)).resolves.toBe('published');
  expect(rpc.mock.calls).toEqual([
    ['get_report_image_machine_attempt', args], ['finalize_report_image_machine_recovery', args],
  ]);
  expect(fixture.token).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each(['hash', 'size', 'mime', 'missing'] as const)('leaves object private if stored %s cannot be verified', async kind => {
  const response = kind === 'missing' ? new Response(null, { status: 404 })
    : new Response(kind === 'hash' ? Buffer.alloc(bytes.length, 42) : kind === 'size' ? Buffer.alloc(bytes.length + 1) : bytes,
      { headers: { 'content-type': kind === 'mime' ? 'image/png' : 'image/webp' } });
  fetchMock.mockResolvedValueOnce(response);
  await expect(recoverReportImageThroughMachine(input)).resolves.toBe('unverified');
  expect(fixture.verifierRpc).toHaveBeenCalledExactlyOnceWith('read_report_image_machine_recovery_intent');
  expect(rpc).not.toHaveBeenCalledWith('finalize_report_image_machine_recovery', args);
});

it('fails closed when a verifier response no longer matches the currently scoped actor session', async () => {
  fixture.verifierRpc.mockResolvedValueOnce({ data: { ...intent, actorSessionId: uuid(10) }, error: null });
  await expect(recoverReportImageThroughMachine(input)).resolves.toBe('unverified');
  expect(fetchMock).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalledWith('finalize_report_image_machine_recovery', args);
});

it('checks status without fetching bytes when the grant acknowledgement is lost', async () => {
  rpc.mockResolvedValueOnce({ data: 'recoverable', error: null })
    .mockResolvedValueOnce({ data: null, error: { message: 'synthetic response loss' } })
    .mockResolvedValueOnce({ data: 'waiting', error: null });
  await expect(recoverReportImageThroughMachine(input)).resolves.toBe('waiting');
  expect(fixture.token).toHaveBeenCalledTimes(1);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(3);
});

it('leaves the result unresolved when finalization is not confirmed', async () => {
  rpc.mockResolvedValueOnce({ data: 'recoverable', error: null }).mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: 'synthetic response loss' } });
  await expect(recoverReportImageThroughMachine(input)).resolves.toBe('unverified');
  rpc.mockResolvedValueOnce({ data: 'published', error: null });
  await expect(recoverReportImageThroughMachine(input)).resolves.toBe('published');
  expect(fixture.token).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
