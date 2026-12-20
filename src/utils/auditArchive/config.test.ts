import { describe, expect, it } from 'vitest';
import { archiveConfig, archiveWriterOptions } from './config';
import type { Control } from './contracts';
const env = { APP_ENV: 'staging', AUDIT_ARCHIVE_MODE: 'inventory', GCS_AUDIT_BUCKET: 'care-record-staging-test-audit-worm', GCP_PROJECT_ID: 'staging-project', EXPECTED_GCP_PROJECT_ID: 'staging-project', AUDIT_CONTROL_OBJECT: 'control/staging/root.json', AUDIT_CONTROL_GENERATION: '9007199254740993', AUDIT_CONTROL_SHA256: 'a'.repeat(64), AUDIT_CONTROL_SIZE: '300' };
describe('archive environment isolation', () => {
  it('requires explicit mode, environment bucket and independently pinned receipt', () => {
    expect(archiveConfig(env).pinned.generation).toBe('9007199254740993');
    for (const overrides of [{ AUDIT_ARCHIVE_MODE: '' }, { GCS_AUDIT_BUCKET: 'care-record-archive-7y' }, { GCS_AUDIT_BUCKET: 'care-record-production-test-audit-worm' }, { EXPECTED_GCP_PROJECT_ID: 'production-project' }, { AUDIT_CONTROL_SHA256: '' }, { EXTERNAL_INTEGRATIONS_ENABLED: 'false' }]) {
      expect(() => archiveConfig({ ...env, ...overrides })).toThrow();
    }
  });
});

describe('gzip chunk writer configuration', () => {
  const cutoverId = '15000000-0000-4000-8000-000000000001';
  const control = (environment: Control['environment']): Control => ({
    schema: 'audit-control:1', environment, cutoverId, baselineFinalized: true,
    baseline: { name: `control/${environment}/baseline.json`, generation: '5', size: '100', digest: 'a'.repeat(64) },
    monitoringStartedAt: '2026-01-01T00:00:00Z',
  });
  const flag = { AUDIT_ARCHIVE_CHUNK_FORMAT: 'gzip', AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID: cutoverId };
  it('defaults to JSON, including rollback when the old approval pin remains configured', () => {
    const config = { environment: 'production', mode: 'v2' } as const;
    for (const format of [undefined, '', 'json']) {
      expect(archiveWriterOptions(config, control('production'), { ...flag, AUDIT_ARCHIVE_CHUNK_FORMAT: format }))
        .toEqual({ chunkFormat: 'json' });
    }
  });
  it('accepts gzip only for a matching environment and the approved finalized cutover', () => {
    for (const environment of ['staging', 'production'] as const) {
      const config = { environment, mode: 'v2' } as const;
      const pinned = control(environment);
      expect(archiveWriterOptions(config, pinned, flag)).toEqual({ chunkFormat: 'gzip', gzipApprovedCutoverId: cutoverId });
      for (const overrides of [
        { AUDIT_ARCHIVE_CHUNK_FORMAT: 'GZIP' }, { AUDIT_ARCHIVE_CHUNK_FORMAT: ' gzip' },
        { AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID: undefined }, { AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID: 'pre-cutover' },
        { AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID: '15000000-0000-4000-8000-000000000002' },
      ]) expect(() => archiveWriterOptions(config, pinned, { ...flag, ...overrides })).toThrow('not_configured');
      expect(() => archiveWriterOptions({ ...config, mode: 'inventory' }, pinned, flag)).toThrow('not_configured');
      expect(() => archiveWriterOptions(config, { ...pinned, baselineFinalized: false }, flag)).toThrow('not_configured');
      expect(() => archiveWriterOptions(config, { ...pinned, baseline: null }, flag)).toThrow('not_configured');
      expect(() => archiveWriterOptions(config, { ...pinned, environment: 'local' }, flag)).toThrow('not_configured');
    }
  });
});
