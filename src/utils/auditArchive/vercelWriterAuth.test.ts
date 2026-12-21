import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { archiveWriterOptions } from './config';
import { type Control, type Event, type Source, encode, sha256 } from './contracts';
import { createArchiveStore } from './gcs';
import { loadControl, readPreservedArchive, runArchive } from './publisher';
import { archiveWriterAuthMode, createVercelArchiveWriterAuth, writerAuthStage } from './vercelWriterAuth';

const clock = Date.parse('2026-12-19T15:00:00Z');
const seconds = clock / 1000;
const bucket = 'care-record-production-01234abc-audit-archive-10y';
const scope = { environment: 'production', bucket };
const subject = 'owner:fixture:project:care-fixture:environment:production';
const fakeServerToken = 'fixture-signature-never-used-with-real-services';
const type = 'urn:ietf:params:oauth:token-type:access_token';
const account = 'cr-audit-writer-production@fixture-cloud.iam.gserviceaccount.com';
const commit = '0'.repeat(40);
const env = {
  APP_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production',
  VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_COMMIT_SHA: commit,
  AUDIT_ARCHIVE_STORAGE_AUTH: 'vercel-wif', AUDIT_ARCHIVE_VERCEL_TEAM: 'fixture', AUDIT_ARCHIVE_VERCEL_TEAM_ID: 'team_test123',
  AUDIT_ARCHIVE_VERCEL_PROJECT: 'care-fixture', AUDIT_ARCHIVE_VERCEL_PROJECT_ID: 'prj_test123',
  AUDIT_ARCHIVE_VERCEL_GIT_SHA: commit, AUDIT_ARCHIVE_WIF_PROJECT_NUMBER: '123456789',
  AUDIT_ARCHIVE_WIF_POOL: 'fixture-pool', AUDIT_ARCHIVE_WIF_PROVIDER: 'fixture-provider',
  GCP_PROJECT_ID: 'fixture-cloud', EXPECTED_GCP_PROJECT_ID: 'fixture-cloud',
  AUDIT_ARCHIVE_WRITER_SERVICE_ACCOUNT: account, AUDIT_ARCHIVE_WRITER_BUCKET: bucket, GCS_AUDIT_BUCKET: bucket,
  GCP_SERVICE_ACCOUNT_KEY_JSON: 'existing unrelated key setting deliberately not parsed',
};
const stsAudience = '//iam.googleapis.com/projects/123456789/locations/global/workloadIdentityPools/fixture-pool/providers/fixture-provider';
const claims = {
  iss: 'https://oidc.vercel.com/fixture', aud: 'https://vercel.com/fixture', sub: subject,
  owner: 'fixture', owner_id: 'team_test123', project: 'care-fixture', project_id: 'prj_test123',
  environment: 'production', iat: seconds, nbf: seconds, exp: seconds + 3600,
};
const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(overrides = {}, header = {}) {
  return [base64({ alg: 'RS256', kid: 'fixture', ...header }), base64({ ...claims, ...overrides }),
    Buffer.from(fakeServerToken).toString('base64url')].join('.');
}
const metadata = new URL(`https://storage.googleapis.com/storage/v1/b/${bucket}/o/archive%2Fproduction%2Fmanifests%2F1.json`);
const stsOK = { access_token: 'fixture-sts', issued_token_type: type, token_type: 'Bearer', expires_in: 3600 };
const iamOK = { accessToken: 'fixture-writer', expireTime: new Date(clock + 600_000).toISOString() };
const ok = (value: unknown) => Response.json(value);
const auth = (send: typeof fetch, input = jwt(), e = env) => createVercelArchiveWriterAuth(scope, input, e, send, () => clock);
afterEach(() => vi.unstubAllGlobals());

function fakeStorage() {
  const objects = new Map<string, { bytes: Buffer; generation: string; contentType: string }>();
  let generation = BigInt('9007199254740993');
  function put(name: string, bytes: Buffer, contentType = 'application/json') {
    const obj = { bytes, generation: String(++generation), contentType };
    objects.set(name, obj);
    return { name, generation: obj.generation, size: String(bytes.length), digest: sha256(bytes) };
  }
  const send = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer fixture-writer');
    expect(init?.redirect).toBe('error');
    const base = `/storage/v1/b/${bucket}/o`;
    if (url.pathname === `/upload${base}`) {
      const name = url.searchParams.get('name')!;
      expect(init?.method).toBe('POST');
      expect(url.searchParams.get('ifGenerationMatch')).toBe('0');
      if (objects.has(name)) return new Response(null, { status: 412 });
      put(name, Buffer.from(init!.body as Uint8Array), headers.get('content-type')!);
      return ok({});
    }
    if (url.pathname === base) {
      const prefix = url.searchParams.get('prefix')!;
      return ok({ items: [...objects.keys()].filter(name => name.startsWith(prefix)).map(name => ({ name })) });
    }
    expect(url.pathname.startsWith(`${base}/`)).toBe(true);
    const name = decodeURIComponent(url.pathname.slice(base.length + 1));
    const item = objects.get(name);
    const providedGeneration = url.searchParams.get('generation');
    if (!item || (providedGeneration && providedGeneration !== item.generation)) return new Response(null, { status: 404 });
    if (url.searchParams.get('alt') === 'media') {
      if (item.contentType === 'application/gzip') expect(headers.get('accept-encoding')).toBe('identity');
      return new Response(new Uint8Array(item.bytes), { headers: { 'content-type': item.contentType } });
    }
    return ok({ generation: item.generation, size: String(item.bytes.length), contentType: item.contentType });
  });
  return { objects, put, send };
}

const trialCutover = '15000000-0000-4000-8000-000000000001';
function rowAndSource(sequence: string, previousHash: string): { row: Event; source: Source } {
  const id = randomUUID(), eventId = randomUUID();
  const fields = [null, null, 'fixture', 'audit', null, 'success', null, null, null, new Date(clock).toISOString(),
    { text: '合成の監査データ'.repeat(25) }, null, null];
  const canonical = encode([2, trialCutover, 'global', sequence, id, eventId, ...fields, previousHash]);
  const hash = sha256(canonical);
  const row: Event = {
    version: 2, kind: 'v2', scope: 'global', cutoverId: trialCutover, id, eventId, sequence,
    previousHash, hash, canonical: canonical.toString('base64'),
    inventory: encode(['audit-inventory:2', id, eventId, ...fields, previousHash, hash, 2, 'global', sequence, trialCutover]).toString('base64'),
  };
  return { row, source: {
    async begin() { return randomUUID(); },
    async page() { return { items: [{ kind: 'head', scope: 'global', sequence, hash, cutoverId: trialCutover }, row],
      cursor: ['v2', 'global', sequence, id], more: false }; },
    async cache() {}, async record() {},
  } };
}

describe('production-only dedicated Vercel archive credential', () => {
  it('explicitly opts in and rejects unsupported modes, preserving the legacy default', () => {
    expect(archiveWriterAuthMode({})).toBe('legacy');
    expect(archiveWriterAuthMode({ AUDIT_ARCHIVE_STORAGE_AUTH: 'legacy' })).toBe('legacy');
    expect(() => archiveWriterAuthMode({ AUDIT_ARCHIVE_STORAGE_AUTH: '' })).toThrow('not_configured');
    expect(() => archiveWriterAuthMode({ AUDIT_ARCHIVE_STORAGE_AUTH: 'auto' })).toThrow('not_configured');
  });

  it('fails closed for environment, deployment, identity, GCP and destination mismatches before I/O', () => {
    const send = vi.fn<typeof fetch>();
    for (const [key, value] of [
      ['APP_ENV', 'staging'], ['VERCEL', undefined], ['VERCEL_ENV', 'preview'], ['VERCEL_TARGET_ENV', 'staging'],
      ['VERCEL_GIT_COMMIT_REF', 'another-branch'], ['VERCEL_GIT_COMMIT_SHA', '1'.repeat(40)],
      ['AUDIT_ARCHIVE_VERCEL_TEAM_ID', 'prj_test123'], ['AUDIT_ARCHIVE_VERCEL_PROJECT_ID', 'team_test123'],
      ['AUDIT_ARCHIVE_WRITER_SERVICE_ACCOUNT', 'legacy@fixture-cloud.iam.gserviceaccount.com'],
      ['AUDIT_ARCHIVE_WIF_PROVIDER', 'fixture/invalid'], ['GCP_PROJECT_ID', 'different-cloud'],
      ['AUDIT_ARCHIVE_WRITER_BUCKET', 'different-bucket'], ['GCS_AUDIT_LEGACY_BUCKET', bucket],
      ['EXTERNAL_INTEGRATIONS_ENABLED', 'false'],
    ] as const) expect(() => createVercelArchiveWriterAuth(scope, jwt(), { ...env, [key]: value }, send, () => clock)).toThrow('not_configured');
    expect(() => createVercelArchiveWriterAuth({ ...scope, environment: 'staging' }, jwt(), env, send, () => clock)).toThrow('not_configured');
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects untrusted local claim shapes before asking GCP to validate', () => {
    const send = vi.fn<typeof fetch>();
    for (const token of [null, jwt({}, { alg: 'none' }), jwt({ iss: 'https://oidc.vercel.com' }),
      jwt({ aud: ['https://vercel.com/fixture'] }), jwt({ sub: subject.replace('production', 'preview') }),
      jwt({ owner_id: 'team_other' }), jwt({ project_id: 'prj_other' }), jwt({ environment: 'preview' }),
      jwt({ iat: seconds + 1 }), jwt({ nbf: seconds + 1 }), jwt({ exp: seconds + 30 }), jwt({ exp: seconds + 7201 }),
      jwt({ iat: seconds - 3601, exp: seconds + 3600 }), jwt({ exp: seconds + 43200 })]) {
      expect(() => createVercelArchiveWriterAuth(scope, token, env, send, () => clock)).toThrow('not_configured');
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('accepts a two-hour production Function assertion without extending downstream tokens', async () => {
    const token = jwt({ exp: seconds + 7200 });
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(ok(stsOK)).mockResolvedValueOnce(ok(iamOK));
    await expect(auth(send, token)(metadata)).resolves.toEqual({ authorization: 'Bearer fixture-writer' });
    expect(JSON.parse(String(send.mock.calls[1][1]?.body)).lifetime).toBe('600s');

    const tooLong = vi.fn<typeof fetch>().mockResolvedValueOnce(ok({ ...stsOK, expires_in: 3601 }));
    await expect(auth(tooLong, token)(metadata)).rejects.toMatchObject({ category: 'unavailable' });
    expect(tooLong).toHaveBeenCalledTimes(1);
  });

  it('exchanges only at fixed endpoints, requests a 600s dedicated identity, and reuses it in the same invocation', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(ok(stsOK)).mockResolvedValueOnce(ok(iamOK));
    const writer = auth(send);
    expect(await writer(metadata)).toEqual({ authorization: 'Bearer fixture-writer' });
    expect(await writer(metadata)).toEqual({ authorization: 'Bearer fixture-writer' });
    expect(send).toHaveBeenCalledTimes(2);
    const [first, firstReq] = send.mock.calls[0];
    const [second, secondReq] = send.mock.calls[1];
    expect(first).toBe('https://sts.googleapis.com/v1/token');
    expect(firstReq).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store' });
    expect(Object.fromEntries(firstReq!.body as URLSearchParams)).toMatchObject({ subject_token: jwt(), audience: stsAudience,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', requested_token_type: type });
    expect(second).toBe(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`);
    expect(secondReq).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store',
      headers: { authorization: 'Bearer fixture-sts' }, body: JSON.stringify({ scope: ['https://www.googleapis.com/auth/devstorage.read_write'], lifetime: '600s' }) });
  });

  it('refuses every out-of-scope destination and never forwards to another host or shared bucket', async () => {
    const send = vi.fn<typeof fetch>();
    const writer = auth(send);
    for (const url of [
      new URL('https://example.test/path'),
      new URL(metadata.href.replace(bucket, 'legacy-bucket')),
      new URL(metadata.href.replace('archive%2Fproduction', 'verification%2Fproduction')),
      new URL(metadata.href.replace('archive%2Fproduction', 'archive%2Fstaging')),
      new URL(metadata.href + '?generation=1&generation=2'),
      new URL(`https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?uploadType=media&name=control/production/test&ifGenerationMatch=0`),
      new URL(`https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?uploadType=media&name=archive/production/test&ifGenerationMatch=1`),
    ]) await expect(writer(url)).rejects.toMatchObject({ category: 'not_configured' });
    expect(send).not.toHaveBeenCalled();
  });

  it('does not retry or use fallback on STS verification, redirect, response size or IAM duration failure', async () => {
    for (const response of [new Response('sensitive arbitrary body', { status: 403 }),
      new Response(null, { status: 302, headers: { location: 'https://example.test' } }),
      ok({ ...stsOK, access_token: 'A'.repeat(33_000) })]) {
      const send = vi.fn<typeof fetch>().mockResolvedValueOnce(response);
      const writer = auth(send);
      await expect(writer(metadata)).rejects.toMatchObject({ category: 'unavailable' });
      await expect(writer(metadata)).rejects.toMatchObject({ category: 'unavailable' });
      expect(send).toHaveBeenCalledTimes(1);
    }
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(ok(stsOK))
      .mockResolvedValueOnce(ok({ ...iamOK, expireTime: new Date(clock + 3600_000).toISOString() }));
    await expect(auth(send)(metadata)).rejects.toMatchObject({ category: 'unavailable' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('reaches the real GCS store adapter without ever reading the default credentials', async () => {
    // The existing legacy env deliberately contains an invalid key value.
    vi.stubEnv('GCP_SERVICE_ACCOUNT_KEY_JSON', env.GCP_SERVICE_ACCOUNT_KEY_JSON);
    const identity = vi.fn<typeof fetch>().mockResolvedValueOnce(ok(stsOK)).mockResolvedValueOnce(ok(iamOK));
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(ok({ generation: '1234567890123456789', size: '2' }))
      .mockResolvedValueOnce(new Response('{}'));
    vi.stubGlobal('fetch', transport);
    const store = createArchiveStore(bucket, 'archive/production/', auth(identity));
    await expect(store.read('control/production/example.json')).resolves.toMatchObject({ ref: { generation: '1234567890123456789' } });
    expect(transport).toHaveBeenCalledTimes(2);
    for (const [, init] of transport.mock.calls) expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-writer');
  });
  it('uses dedicated auth for both initial raw JSON and approved gzip, then fully replays both through a separate reader instance', async () => {
    vi.stubEnv('GCP_SERVICE_ACCOUNT_KEY_JSON', env.GCP_SERVICE_ACCOUNT_KEY_JSON);
    const external = fakeStorage();
    vi.stubGlobal('fetch', external.send);
    const identity = vi.fn<typeof fetch>().mockResolvedValueOnce(ok(stsOK)).mockResolvedValueOnce(ok(iamOK));
    const archive = createArchiveStore(bucket, 'archive/production/', auth(identity));
    const empty = sha256(Buffer.alloc(0));
    const inventoryReceipt = external.put('archive/production/pre-cutover/manifests/1.json', encode({
      schema: 'audit-manifest:1', environment: 'production', cutoverId: 'pre-cutover', ordinal: '1',
      previousDigest: null, run: randomUUID(), createdAt: new Date(clock).toISOString(), kind: 'inventory',
      chunk: null, v1Count: '0', v1Digest: empty, ranges: [],
      snapshot: { cursor: null, v1Count: '0', v1Digest: empty, heads: [], requiredScopes: [] },
    }));
    const baseline = external.put(`control/production/${trialCutover}/baseline.json`, encode({
      schema: 'audit-baseline:1', environment: 'production', cutoverId: trialCutover, v1Count: '0', v1Digest: empty,
      inventoryReceipt, historicalVerdict: 'unresolved',
    }));
    const control: Control = { schema: 'audit-control:1', environment: 'production', cutoverId: trialCutover,
      baselineFinalized: true, baseline, monitoringStartedAt: new Date(clock).toISOString() };
    const controlPin = external.put(`control/production/${trialCutover}/control.json`, encode(control));
    const pinned = await loadControl(archive, controlPin, 'production');
    const config = { environment: 'production', mode: 'v2' } as const;
    const gzip = archiveWriterOptions(config, pinned, {
      AUDIT_ARCHIVE_CHUNK_FORMAT: 'gzip', AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID: trialCutover,
    });
    const first = rowAndSource('1', `GENESIS:v2:${trialCutover}:global`);
    await expect(runArchive(archive, first.source, pinned, undefined, gzip)).rejects.toMatchObject({ category: 'not_configured' });
    expect([...external.objects.keys()].filter(name => name.includes('/chunks/'))).toHaveLength(0);

    await expect(runArchive(archive, first.source, pinned, undefined, archiveWriterOptions(config, pinned, {})))
      .resolves.toMatchObject({ status: 'complete', archived: '1' });
    const initial = [...external.objects.entries()].filter(([name]) => name.includes('/chunks/'));
    expect(initial).toHaveLength(1);
    expect(initial[0][0]).toMatch(/\.json$/);
    expect(initial[0][1].contentType).toBe('application/json');

    const second = rowAndSource('2', first.row.hash!);
    await expect(runArchive(archive, second.source, pinned, undefined, gzip))
      .resolves.toMatchObject({ status: 'complete', archived: '1' });
    const next = [...external.objects.entries()].find(([name]) => name.endsWith('.json.gz'))!;
    expect(next[1].contentType).toBe('application/gzip');
    expect(next[1].bytes.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    expect(identity).toHaveBeenCalledTimes(2);

    const readerIdentity = vi.fn<typeof fetch>().mockResolvedValueOnce(ok(stsOK)).mockResolvedValueOnce(ok(iamOK));
    const reader = createArchiveStore(bucket, 'archive/production/', auth(readerIdentity));
    const full = await readPreservedArchive(reader, controlPin, 'production');
    expect(full.inventory.size).toBe(2);
    expect(full.positions.get('global')).toEqual({ sequence: '2', hash: second.row.hash });
    expect(readerIdentity).toHaveBeenCalledTimes(2);
  });

});

describe('writer diagnostics', () => {
  it.each([
    [null, 'oidc_missing'], ['sensitive input', 'oidc_format'],
    [jwt({ aud: 'private' }), 'oidc_audience'], [jwt({ nbf: undefined }), 'oidc_time_fields'],
    [jwt({ exp: seconds }), 'oidc_time_window'], [jwt({ owner_id: 'other' }), 'oidc_identity'],
  ] as const)('rejects before I/O with a fixed diagnostic #%#', (token, stage) => {
    const send = vi.fn();
    expect.assertions(3);
    try {
      createVercelArchiveWriterAuth(scope, token, env, send, () => clock);
    } catch (error) {
      expect(writerAuthStage(error)).toBe(stage);
      expect(error).toMatchObject({ message: 'not_configured' });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['sts', 'iam'])('classifies %s without forwarding upstream details', async stage => {
    const send = vi.fn().mockRejectedValue(new Error('private upstream message'));
    if (stage === 'iam') send.mockResolvedValueOnce(ok(stsOK));
    const failure = await auth(send)(metadata).catch(error => error);
    expect(writerAuthStage(failure)).toBe(stage);
    expect(failure.message).toBe('unavailable');
    expect(writerAuthStage({ stage: 'private input' })).toBeUndefined();
  });
});
