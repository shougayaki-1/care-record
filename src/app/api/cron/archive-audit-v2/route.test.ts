import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ writer: vi.fn(), config: vi.fn(), store: vi.fn(), control: vi.fn(), run: vi.fn(), health: vi.fn(), source: vi.fn() }));
vi.mock('@/utils/auditArchive/config', async importOriginal => ({
  ...await importOriginal<typeof import('@/utils/auditArchive/config')>(),
  archiveConfig: mocks.config,
}));
vi.mock('@/utils/auditArchive/vercelWriterAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/utils/auditArchive/vercelWriterAuth')>(),
  createVercelArchiveWriterAuth: mocks.writer,
}));
vi.mock('@/utils/auditArchive/gcs', () => ({ createArchiveStore: mocks.store }));
vi.mock('@/utils/auditArchive/source', () => ({ createArchiveSource: mocks.source }));
vi.mock('@/utils/auditArchive/publisher', () => ({ loadControl: mocks.control, runArchive: mocks.run, archiveHealth: mocks.health, archivePrefix: () => 'archive/staging/pre-cutover/' }));
import { GET } from './route';
const request = (auth = 'Bearer test-only', environment = 'staging', mode = '') => new NextRequest(`https://example.test/api/cron/archive-audit-v2${mode}`, { headers: { authorization: auth, 'x-carerecord-environment': environment } });
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv('CRON_SECRET', 'test-only');
  vi.stubEnv('AUDIT_ARCHIVE_STORAGE_AUTH', undefined);
  vi.stubEnv('AUDIT_ARCHIVE_CHUNK_FORMAT', undefined);
  vi.stubEnv('AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID', undefined);
  mocks.config.mockReturnValue({ environment: 'staging', mode: 'inventory', bucket: 'test', pinned: {} });
  mocks.control.mockResolvedValue({ environment: 'staging', baselineFinalized: false });
  mocks.run.mockResolvedValue({ status: 'inventory', archived: '501' });
});
const productionCutover = '15000000-0000-4000-8000-000000000001';
function useProductionV2() {
  mocks.config.mockReturnValue({ environment: 'production', mode: 'v2', bucket: 'test', pinned: {} });
  mocks.control.mockResolvedValue({
    environment: 'production', baselineFinalized: true, cutoverId: productionCutover,
    baseline: { name: 'control/production/baseline.json', digest: 'a'.repeat(64), size: '25', generation: '42' },
  });
}
describe('archive route', () => {
  it('rejects absent/invalid secrets before reading DB or GCS and never caches responses', async () => {
    for (const auth of ['', 'Bearer wrong']) {
      const response = await GET(request(auth));
      expect(response.status).toBe(401); expect(response.headers.get('cache-control')).toContain('private, no-store');
    }
    vi.stubEnv('CRON_SECRET', ''); expect((await GET(request())).status).toBe(401);
    expect(mocks.store).not.toHaveBeenCalled(); expect(mocks.source).not.toHaveBeenCalled();
  });
  it('rejects environment mismatch before any external access', async () => {
    expect((await GET(request('Bearer test-only', 'production'))).status).toBe(403);
    expect(mocks.store).not.toHaveBeenCalled();
  });
  it('defaults to legacy transport and raw JSON', async () => {
    expect((await GET(request())).status).toBe(202);
    expect(mocks.store).toHaveBeenCalledExactlyOnceWith('test', 'archive/staging/');
    expect(mocks.writer).not.toHaveBeenCalled();
    expect(mocks.run.mock.lastCall?.[4]).toEqual({ chunkFormat: 'json' });
  });
  it('passes production dedicated auth and gzip approval together without fallback', async () => {
    useProductionV2();
    const header = 'fixture-token';
    const scoped = vi.fn();
    mocks.writer.mockReturnValue(scoped);
    mocks.run.mockResolvedValue({ status: 'complete', archived: '1' });
    vi.stubEnv('AUDIT_ARCHIVE_STORAGE_AUTH', 'vercel-wif');
    vi.stubEnv('AUDIT_ARCHIVE_CHUNK_FORMAT', 'gzip');
    vi.stubEnv('AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID', productionCutover);
    const req = new NextRequest('https://example.test/api/cron/archive-audit-v2', { headers: {
      authorization: 'Bearer test-only', 'x-carerecord-environment': 'production', 'x-vercel-oidc-token': header,
    } });
    expect((await GET(req)).status).toBe(200);
    expect(mocks.writer).toHaveBeenLastCalledWith(mocks.config.mock.results.at(-1)?.value, header);
    expect(mocks.store).toHaveBeenCalledExactlyOnceWith('test', 'archive/production/', scoped, expect.any(Function));
    expect(mocks.source.mock.lastCall?.[2]).toBe(mocks.store.mock.lastCall?.[3]);
    expect(mocks.run.mock.lastCall?.[4]).toEqual({ chunkFormat: 'gzip', gzipApprovedCutoverId: productionCutover });

    mocks.source.mockClear(); mocks.run.mockClear(); mocks.store.mockClear();
    mocks.writer.mockImplementationOnce(() => { throw new Error('private auth details'); });
    const refusedAuth = await GET(req);
    expect(refusedAuth.status).toBe(503);
    expect(await refusedAuth.json()).toEqual({ ok: false, status: 'unavailable' });
    expect(mocks.store).not.toHaveBeenCalled();
    expect(mocks.source).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();

    vi.stubEnv('AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID', '15000000-0000-4000-8000-000000000002');
    const refusedGzip = await GET(req);
    expect(refusedGzip.status).toBe(503);
    expect(await refusedGzip.json()).toEqual({ ok: false, status: 'not_configured' });
    expect(mocks.store).toHaveBeenCalledExactlyOnceWith('test', 'archive/production/', scoped, expect.any(Function));
    expect(mocks.source).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
  });
  it('reports inventory as provisional and complete only after baseline activation', async () => {
    let response = await GET(request()); expect(response.status).toBe(202); expect((await response.json()).ok).toBe(false);
    mocks.config.mockReturnValue({ environment: 'staging', mode: 'v2', bucket: 'test', pinned: {} });
    mocks.control.mockResolvedValue({ environment: 'staging', baselineFinalized: true });
    mocks.run.mockResolvedValue({ status: 'complete', archived: '501' });
    response = await GET(request()); expect(response.status).toBe(200); expect((await response.json()).ok).toBe(true);
  });
  it('cannot opt into gzip via an HTTP query or request header', async () => {
    useProductionV2();
    mocks.run.mockResolvedValue({ status: 'complete', archived: '1' });
    const response = await GET(new NextRequest(
      'https://example.test/api/cron/archive-audit-v2?compression=gzip&chunkFormat=gzip',
      { headers: { authorization: 'Bearer test-only', 'x-carerecord-environment': 'production', 'x-audit-chunk-format': 'gzip' } },
    ));
    expect(response.status).toBe(200);
    expect(mocks.run.mock.lastCall?.[4]).toEqual({ chunkFormat: 'json' });
  });
  it('requires exact deployment-side gzip approval, not an inventory or stale cutover flag', async () => {
    vi.stubEnv('AUDIT_ARCHIVE_CHUNK_FORMAT', 'gzip');
    vi.stubEnv('AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID', productionCutover);
    const inventory = await GET(request());
    expect(inventory.status).toBe(503);
    expect(await inventory.json()).toEqual({ ok: false, status: 'not_configured' });
    useProductionV2();
    vi.stubEnv('AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID', '15000000-0000-4000-8000-000000000002');
    expect((await GET(request('Bearer test-only', 'production'))).status).toBe(503);
    expect(mocks.source).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
  });
  it('passes a valid opt-in without promoting an incomplete run to success', async () => {
    useProductionV2();
    vi.stubEnv('AUDIT_ARCHIVE_CHUNK_FORMAT', 'gzip');
    vi.stubEnv('AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID', productionCutover);
    mocks.run.mockResolvedValue({ status: 'incomplete', archived: '0' });
    const response = await GET(request('Bearer test-only', 'production'));
    expect(mocks.run.mock.lastCall?.[4]).toEqual({ chunkFormat: 'gzip', gzipApprovedCutoverId: productionCutover });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ ok: false, status: 'incomplete', archived: '0' });
  });
  it('returns fixed unavailable classification without leaking identifiers or error details', async () => {
    mocks.run.mockRejectedValue(new Error('sensitive-event-id SECRET canonical-data'));
    const response = await GET(request()); expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"ok":false,"status":"unavailable"}');
  });
  it('health mode ignores writer opt-in, does not start a snapshot, and treats backlog as non-success', async () => {
    vi.stubEnv('AUDIT_ARCHIVE_CHUNK_FORMAT', 'gzip');
    mocks.health.mockResolvedValue({ critical: true, category: 'archive_incomplete' });
    const response = await GET(request('Bearer test-only', 'staging', '?mode=health'));
    expect(response.status).toBe(503); expect(mocks.source).not.toHaveBeenCalled(); expect(mocks.run).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({ ok: false, critical: true, category: 'archive_incomplete' });
  });
  it('returns the complete healthy status tuple expected by the read-only monitor', async () => {
    mocks.health.mockResolvedValue({ critical: false, category: 'archive_current' });
    const response = await GET(request('Bearer test-only', 'staging', '?mode=health'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, critical: false, category: 'archive_current' });
    expect(mocks.source).not.toHaveBeenCalled(); expect(mocks.run).not.toHaveBeenCalled();
  });
});

it('logs only a constant stage after authentication and keeps the response generic', async () => {
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    vi.stubEnv('AUDIT_ARCHIVE_STORAGE_AUTH', 'vercel-wif');
    mocks.config.mockImplementation(() => { throw new Error('private configuration'); });
    expect((await GET(request('wrong'))).status).toBe(401);
    expect(log).not.toHaveBeenCalled();
    const response = await GET(request());
    expect(await response.json()).toEqual({ ok: false, status: 'unavailable' });
    expect(log.mock.calls).toEqual([['[audit-writer] failure', 'archive_config']]);
  } finally {
    log.mockRestore();
  }
});

it('does not report healthy after the shared deadline even if the provider returns success', async () => {
  useProductionV2();
  vi.stubEnv('AUDIT_ARCHIVE_STORAGE_AUTH', 'vercel-wif');
  const now = vi.spyOn(Date, 'now').mockReturnValue(100);
  try {
    mocks.health.mockImplementationOnce(async () => {
      now.mockReturnValue(24100);
      return { critical: false };
    });
    const response = await GET(request('Bearer test-only', 'production', '?mode=health'));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, status: 'incomplete' });
    expect(mocks.source).not.toHaveBeenCalled();
  } finally {
    now.mockRestore();
  }
});

it('restricts the independent monitor to health and rejects shared credentials', async () => {
  useProductionV2();
  vi.stubEnv('APP_ENV', 'production');
  vi.stubEnv('AUDIT_ARCHIVE_STORAGE_AUTH', 'vercel-wif');
  vi.stubEnv('AUDIT_MONITOR_SECRET', 'read-only-fixture');
  mocks.health.mockResolvedValue({ critical: false });
  const monitor = (query = '') => request('Bearer read-only-fixture', 'production', query);
  expect((await GET(monitor('?mode=health'))).status).toBe(200);
  expect((await GET(monitor())).status).toBe(401);
  vi.stubEnv('AUDIT_ARCHIVE_STORAGE_AUTH', 'legacy');
  expect((await GET(monitor('?mode=health'))).status).toBe(401);
  vi.stubEnv('CRON_SECRET', 'read-only-fixture');
  expect((await GET(monitor())).status).toBe(401);
  expect(mocks.source).not.toHaveBeenCalled();
});
