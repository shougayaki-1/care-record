import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../../../../../audit-writer/app/api/cron/archive-audit-v2/route';
import { GET as archive } from './route';

vi.mock('./route', () => ({ GET: vi.fn(() => NextResponse.json({ ok: true })) }));
const request = (query = '') => new NextRequest('https://example.test/api/cron/archive-audit-v2' + query);
beforeEach(() => {
  vi.stubEnv('APP_ENV', 'production');
  vi.stubEnv('EXTERNAL_INTEGRATIONS_ENABLED', 'true');
  vi.stubEnv('AUDIT_ARCHIVE_STORAGE_AUTH', 'vercel-wif');
  vi.stubEnv('AUDIT_WRITER_PUBLISH_ENABLED', undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each([
  ['APP_ENV', 'staging'],
  ['EXTERNAL_INTEGRATIONS_ENABLED', 'false'],
  ['AUDIT_ARCHIVE_STORAGE_AUTH', 'legacy'],
])('blocks even health when %s is unsafe', async (key, value) => {
  vi.stubEnv(key, value);
  expect((await GET(request('?mode=health'))).status).toBe(503);
  expect(archive).not.toHaveBeenCalled();
});

it('allows health alone until publishing is explicitly enabled', async () => {
  expect((await GET(request())).status).toBe(503);
  expect(archive).not.toHaveBeenCalled();
  expect((await GET(request('?mode=health'))).status).toBe(200);
  vi.stubEnv('AUDIT_WRITER_PUBLISH_ENABLED', 'true');
  expect((await GET(request())).status).toBe(200);
  expect(archive).toHaveBeenCalledTimes(2);
});
