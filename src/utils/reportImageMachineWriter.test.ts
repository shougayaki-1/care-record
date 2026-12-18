import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { downloadBoundWebp, readbackFailureClass } from './reportImageMachineWriter';

vi.mock('server-only', () => ({}));
const fixture = ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000004.webp'].join('/');
const sample = new Uint8Array([1, 2, 3]);
const request = vi.fn();
const origin = 'https://example.supabase.co';
beforeEach(() => {
  request.mockReset();
  vi.stubGlobal('fetch', request);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', origin);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture-apikey');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('uses the exact managed authenticated object route without issuing any signed URL', async () => {
  request.mockResolvedValue(new Response(sample, { headers: { 'content-type': 'image/webp' } }));
  await expect(downloadBoundWebp('fixture-verifier', fixture, 3)).resolves.toEqual(Buffer.from(sample));
  expect(request).toHaveBeenCalledWith(origin + '/storage/v1/object/authenticated/report-images/' + fixture,
    expect.objectContaining({ redirect: 'error', cache: 'no-store', headers: { apikey: 'fixture-apikey', authorization: 'Bearer fixture-verifier' } }));
});
it('does not request a non-canonical path', async () => {
  await expect(downloadBoundWebp('fixture-verifier', 'not-a-canonical-report-image', 3)).resolves.toBeNull();
  expect(request).not.toHaveBeenCalled();
});
it('does not treat truncated or excessive data as proof', async () => {
  request.mockResolvedValueOnce(new Response(sample, { headers: { 'content-type': 'image/webp' } }))
    .mockResolvedValueOnce(new Response(sample, { headers: { 'content-type': 'image/webp' } }));
  await expect(downloadBoundWebp('fixture-verifier', fixture, 4)).resolves.toBeNull();
  await expect(downloadBoundWebp('fixture-verifier', fixture, 2)).resolves.toBeNull();
});
it('does not turn an unexpected type or denied response into stored-object evidence', async () => {
  request.mockResolvedValueOnce(new Response(sample, { headers: { 'content-type': 'image/png' } }))
    .mockResolvedValueOnce(new Response('failure', { status: 400 }));
  await expect(downloadBoundWebp('fixture-verifier', fixture, 3)).resolves.toBeNull();
  await expect(downloadBoundWebp('fixture-verifier', fixture, 3)).resolves.toBeNull();
});

it('classifies failures without returning any provider content', () => {
  expect(readbackFailureClass('{"message":"permission denied for table buckets", "details":"do not echo"}')).toBe('bucket_permission');
  expect(readbackFailureClass('{"error":"TokenOrPath_123","message":"do not echo"}')).toBe('unclassified');
  expect(readbackFailureClass('{"code":"NoSuchKey","message":"do not echo"}')).toBe('object_not_visible');
});
